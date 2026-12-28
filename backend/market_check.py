"""Broker quote verification. Read-only, with one shared on-demand NSE scan."""

import gzip
import io
import json
import re
import threading
import time
from collections import Counter
from datetime import datetime, timedelta
from functools import lru_cache

import httpx
from fastapi import HTTPException

from . import upstox
from .daily import deadline
from .market import IST
from .nse import SYMBOL, positive, number

DIRECTORY = "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz"
BATCH = 180


def market_hours(now=None):
    now = now or datetime.now(IST)
    start = deadline((now.date() - timedelta(days=1)).isoformat())
    return start <= now < start.replace(hour=15, minute=30)


def trade_seconds(value):
    try:
        stamp = int(value) // 1000
        return stamp if 946684800 <= stamp <= 4102444800 else None
    except (TypeError, ValueError, OverflowError):
        return None


def freshness(trade, now=None):
    now = now or datetime.now(IST)
    if not trade:
        return "Time unavailable"
    age = now.timestamp() - trade
    if age < -5:
        return "Check clock"
    if not market_hours(now):
        return "Outside session"
    opened = now.replace(hour=9, minute=15, second=0, microsecond=0)
    if trade < opened.timestamp():
        return "Prior trade"
    return "Recent" if age <= 60 else "Stale"


def instruments(rows):
    valid = [
        (r["trading_symbol"], r["instrument_key"], r["instrument_type"])
        for r in rows
        if isinstance(r, dict)
        and r.get("segment") == "NSE_EQ"
        and r.get("instrument_type") in {"EQ", "BE", "SM", "ST", "BZ"}
        and isinstance(r.get("trading_symbol"), str)
        and re.fullmatch(SYMBOL, r["trading_symbol"])
        and re.fullmatch(r"NSE_EQ\|INE[A-Z0-9]{9}", str(r.get("instrument_key", "")))
    ]
    names = Counter(s for s, _, _ in valid)
    keys = Counter(k for _, k, _ in valid)
    return {
        k: (s, series) for s, k, series in sorted(valid) if names[s] == keys[k] == 1
    }


@lru_cache(maxsize=1)
def _catalogue(session_day):
    # Public file only. Never forward the user's broker credentials.
    with httpx.stream(
        "GET", DIRECTORY, timeout=12, trust_env=False, follow_redirects=False
    ) as response:
        response.raise_for_status()
        buf = io.BytesIO()
        for chunk in response.iter_raw():
            if buf.tell() + len(chunk) > 16_000_000:
                raise ValueError
            buf.write(chunk)
    buf.seek(0)
    with gzip.GzipFile(fileobj=buf) as gz:
        rows = json.loads(gz.read(128_000_000))
    result = instruments(rows)
    if not result:
        raise ValueError
    specs = {
        r["instrument_key"]: (positive(r.get("tick_size")), positive(r.get("lot_size")))
        for r in rows
        if isinstance(r, dict) and r.get("instrument_key") in result
    }
    companies = sorted(
        (result[r["instrument_key"]][0], r.get("name") or r["trading_symbol"])
        for r in rows
        if isinstance(r, dict) and r.get("instrument_key") in result
        and r.get("trading_symbol") == result[r["instrument_key"]][0]
    )
    return result, specs, companies


def company_names():
    return _catalogue(datetime.now(IST).date())[2]



def directory(session_day):
    return _catalogue(session_day)[0]


def previous_close(row):
    price = positive(row.get("last_price"))
    change = number(row.get("net_change"))
    # The OHLC close may roll to the new settlement price after hours.
    if price and change is not None:
        return positive(round(price - change, 6))
    ohlc = row.get("ohlc")
    return positive(ohlc.get("close")) if isinstance(ohlc, dict) else None


def best_price(row, side):
    depth = row.get("depth")
    levels = depth.get(side) if isinstance(depth, dict) else None
    if (
        isinstance(levels, list)
        and levels
        and isinstance(levels[0], dict)
        and positive(levels[0].get("quantity"))
    ):
        return positive(levels[0].get("price"))
    return None


def verified_rows(data, requested):
    if not isinstance(data, dict):
        return
    rows = [
        r
        for r in data.values()
        if isinstance(r, dict) and isinstance(r.get("instrument_token"), str)
    ]
    counts = Counter(r["instrument_token"] for r in rows)
    for row in rows:
        key = row["instrument_token"]
        if (
            key not in requested
            or counts[key] != 1
            or not positive(row.get("last_price"))
        ):
            continue
        symbol, series = requested[key]
        if key.startswith("NSE_EQ|") and row.get("symbol") != symbol:
            continue
        yield symbol, series, row


def order_imbalance(row):
    buy_qty = number(row.get("total_buy_quantity"))
    sell_qty = number(row.get("total_sell_quantity"))
    if buy_qty is None or sell_qty is None or buy_qty < 0 or sell_qty < 0:
        return buy_qty, sell_qty, None
    total = buy_qty + sell_qty
    if total <= 0:
        return buy_qty, sell_qty, None
    return buy_qty, sell_qty, round((buy_qty - sell_qty) / total, 3)


def summarize(symbol, series, row, spec=(None, None)):
    ohlc = row.get("ohlc") if isinstance(row.get("ohlc"), dict) else {}
    prev = previous_close(row)
    price = row["last_price"]
    buy_qty, sell_qty, imbalance = order_imbalance(row)
    return dict(
        symbol=symbol,
        series=series,
        price=price,
        trade=trade_seconds(row.get("last_trade_time")),
        volume=number(row.get("volume")),
        previous=prev,
        open=positive(ohlc.get("open")),
        high=positive(ohlc.get("high")),
        low=positive(ohlc.get("low")),
        average=positive(row.get("average_price")),
        bid=best_price(row, "buy"),
        ask=best_price(row, "sell"),
        buyQty=buy_qty,
        sellQty=sell_qty,
        imbalance=imbalance,
        ceiling=positive(row.get("upper_circuit_limit")),
        floor=positive(row.get("lower_circuit_limit")),
        tickPaise=spec[0],
        lot=spec[1],
        pct=round(100 * (price / prev - 1), 2) if prev else None,
    )


class Board:
    """Publish each scan atomically. Never combine rows from different sweeps."""

    def __init__(self):
        self.lock = threading.Lock()
        self.started = float("-inf")
        self.busy = False
        self.result = {}
        self.processed = 0
        self.total = 0

    def read(self):
        token = upstox.env_token()
        if not token:
            raise HTTPException(
                401, "Start Meridian with npm.cmd run upstox for the market-wide scan."
            )
        with self.lock:
            if (
                not self.busy
                and time.monotonic() - self.started >= 60
                and time.time() - self.result.get("completed", 0) >= 10
            ):
                self.started = time.monotonic()
                self.busy = True
                self.processed = 0
                threading.Thread(
                    target=self.run, args=(token,), daemon=True, name="nse-quotes"
                ).start()
            result = dict(
                self.result, busy=self.busy, processed=self.processed, total=self.total
            )
        now = datetime.now(IST)
        result["marketHours"] = market_hours(now)
        result["rows"] = [
            dict(q, status=freshness(q["trade"], now)) for q in result.get("rows", [])
        ]
        return result

    def run(self, token):
        rows = []
        error = None
        try:
            day = datetime.now(IST).date()
            names, specs, _ = _catalogue(day)
            items = list(names.items())
            with self.lock:
                self.total = len(items)
            for i in range(0, len(items), BATCH):
                batch = dict(items[i : i + BATCH])
                try:
                    data = upstox.fetch(
                        token, "quote", {"instrument_key": ",".join(batch)}
                    )
                    for symbol, series, row in verified_rows(data, batch):
                        spec = specs.get(row["instrument_token"], (None, None))
                        rows.append(summarize(symbol, series, row, spec))
                except HTTPException as exc:
                    if exc.status_code in (401, 403, 429):
                        rows.clear()
                        raise
                    error = exc.detail
                    if not rows:
                        break
                with self.lock:
                    self.processed += len(batch)
        except HTTPException as exc:
            error = exc.detail
        except Exception:
            rows.clear()
            error = "Could not load the Upstox NSE directory or quotes. Retry in one minute."
        finally:
            with self.lock:
                self.result = dict(rows=rows, error=error, completed=int(time.time()))
                self.busy = False


board = Board()
