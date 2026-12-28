"""App-wide read-only Upstox Live Data Engine for Meridian.

Activated automatically ONLY when `UPSTOX_ANALYTICS_TOKEN` is set in the backend
process (via `npm.cmd run upstox` or local `.env`). Never fabricates quotes or
falls back silently to synthetic prices when Upstox is configured.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timedelta
from statistics import mean, pstdev
from typing import Any
from urllib.parse import quote as url_quote

from fastapi import HTTPException
from .market_check import (
    trade_seconds,
    verified_rows,
    market_hours,
    freshness,
    previous_close,
)
from .daily import deadline
from .nse import positive, volume

from . import market, upstox
from .market import IST

logger = logging.getLogger(__name__)

# Official verified Upstox V2/V3 instrument keys for all 24 Meridian universe items.
UNIVERSE_KEYS: dict[str, str] = {
    "NIFTY": "NSE_INDEX|Nifty 50",
    "SENSEX": "BSE_INDEX|SENSEX",
    "BANKNIFTY": "NSE_INDEX|Nifty Bank",
    "INDIAVIX": "NSE_INDEX|India VIX",
    "RELIANCE": "NSE_EQ|INE002A01018",
    "HDFCBANK": "NSE_EQ|INE040A01034",
    "INFY": "NSE_EQ|INE009A01021",
    "TCS": "NSE_EQ|INE467B01029",
    "ICICIBANK": "NSE_EQ|INE090A01021",
    "TMPV": "NSE_EQ|INE155A01022",  # TMPV post-demerger official ISIN
    "BHARTIARTL": "NSE_EQ|INE397D01024",
    "LT": "NSE_EQ|INE018A01030",
    "SBIN": "NSE_EQ|INE062A01020",
    "SUNPHARMA": "NSE_EQ|INE044A01036",
    "MARUTI": "NSE_EQ|INE585B01010",
    "ITC": "NSE_EQ|INE154A01025",
    "TATASTEEL": "NSE_EQ|INE081A01020",
    "HINDUNILVR": "NSE_EQ|INE030A01027",
    "AMBUJACEM": "NSE_EQ|INE079A01024",
    "ONGC": "NSE_EQ|INE213A01029",
    "WIPRO": "NSE_EQ|INE075A01022",
    "AXISBANK": "NSE_EQ|INE238A01034",
    "CIPLA": "NSE_EQ|INE059A01026",
    "JSWSTEEL": "NSE_EQ|INE019A01038",
}
BASE_V3 = "https://api.upstox.com/v3"


def is_active() -> bool:
    return bool(upstox.env_token())


def _compute_metrics_from_bars(bars, ltp, day_vol, avg_price):
    if len(bars) < 26:
        return dict(
            volume=day_vol,
            vwap=avg_price,
            **dict.fromkeys(
                (
                    "sma",
                    "ema",
                    "rsi",
                    "macd",
                    "atr",
                    "rvol",
                    "upper",
                    "lower",
                    "volatility",
                    "resistance",
                    "support",
                )
            ),
        )
    c = [b["close"] for b in bars]
    moves = [b - a for a, b in zip(c, c[1:])]
    tr = [
        max(
            b["high"] - b["low"],
            abs(b["high"] - c[max(i - 1, 0)]),
            abs(b["low"] - c[max(i - 1, 0)]),
        )
        for i, b in enumerate(bars)
    ]
    gain = loss = atr = None
    if len(moves) >= 14:
        gain = mean(max(x, 0) for x in moves[:14])
        loss = mean(max(-x, 0) for x in moves[:14])
        for x in moves[14:]:
            gain = (13 * gain + max(x, 0)) / 14
            loss = (13 * loss + max(-x, 0)) / 14
        atr = mean(tr[:14])
        for x in tr[14:]:
            atr = (atr * 13 + x) / 14

    def _ema(vals: list[float], period: int) -> list[float]:
        v = vals[0]
        out = []
        alpha = 2 / (period + 1)
        for item in vals:
            v += alpha * (item - v)
            out.append(v)
        return out

    sma20 = mean(c[-20:])
    std20 = pstdev(c[-20:]) if len(c) >= 20 else 0.0
    prev_bars = bars[-20:]
    avg_prev_vol = mean(b["volume"] for b in prev_bars)
    rets = [b / a - 1 for a, b in zip(c[-21:], c[-20:])] if len(c) > 20 else [0.0]
    rsi_val = (
        50.0
        if gain is None
        else (
            50.0
            if gain == loss == 0
            else (100.0 if loss == 0 else 100.0 - 100.0 / (1.0 + gain / loss))
        )
    )
    return dict(
        sma=round(sma20, 2),
        ema=round(_ema(c, 20)[-1], 2),
        rsi=round(rsi_val, 2),
        macd=round(_ema(c, 12)[-1] - _ema(c, 26)[-1], 2),
        atr=round(atr, 2),
        volume=day_vol,
        vwap=avg_price,
        rvol=round(day_vol / avg_prev_vol, 2)
        if avg_prev_vol and day_vol is not None
        else None,
        upper=round(sma20 + 2 * std20, 2),
        lower=round(sma20 - 2 * std20, 2),
        volatility=round(pstdev(rets) if len(rets) > 1 else 0.0, 5),
        resistance=round(max(b["high"] for b in prev_bars), 2),
        support=round(min(b["low"] for b in prev_bars), 2),
    )


class UpstoxLiveEngine:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._refresh_lock = threading.Lock()
        self._quotes: dict[str, dict[str, Any]] = {}
        self._candles: dict[tuple[str, str, int], tuple[float, list[dict]]] = {}
        self._last_batch_at: float = float("-inf")
        self._last_error: str | None = None
        self.revision: int = 0
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if not is_active() or self._thread is not None:
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop, daemon=True, name="upstox-live"
        )
        self._thread.start()
        logger.info("Upstox live background refresher started.")

    def stop(self) -> None:
        self._stop.set()
        self._thread = None

    def _loop(self):
        # Refresh quotes independently of slow daily history requests.
        worker = threading.Thread(target=self._warm, daemon=True, name="upstox-history")
        worker.start()
        while not self._stop.is_set():
            self.refresh_quotes(force=True)
            # Do not sleep through the open if the process was left running overnight.
            now = datetime.now(IST)
            opening = deadline((now.date() - timedelta(days=1)).isoformat())
            until_open = (opening - now).total_seconds()
            self._stop.wait(
                8
                if market_hours(now)
                else min(45, until_open)
                if until_open > 0
                else 45
            )

    def _warm(self):
        while not self._stop.is_set():
            for sym in UNIVERSE_KEYS:
                if self._stop.wait(0.2):
                    return
                self.get_bars(sym)
            self._stop.wait(90)

    def refresh_quotes(self, force=False):
        with self._refresh_lock:
            with self._lock:
                if not force and time.monotonic() - self._last_batch_at < 4:
                    return self._quotes
            token = upstox.env_token()
            parsed = {}
            error = None
            try:
                if not token:
                    raise HTTPException(401, "Upstox token missing.")
                data = upstox.fetch(
                    token, "quote", {"instrument_key": ",".join(UNIVERSE_KEYS.values())}
                )
                requested = {k: (s, None) for s, k in UNIVERSE_KEYS.items()}
                for sym, _, row in verified_rows(data, requested):
                    prev = previous_close(row) or 0
                    if prev <= 0:
                        continue
                    trade = trade_seconds(row.get("last_trade_time"))
                    name, sector = (
                        ("Tata Motors Passenger Vehicles", "Automobile")
                        if sym == "TMPV"
                        else market.META[sym][1:3]
                    )
                    if sector == "Index" and not trade:
                        trade = trade_seconds(row.get("timestamp"))
                    price = row["last_price"]
                    parsed[sym] = dict(
                        symbol=sym,
                        name=name,
                        sector=sector,
                        price=price,
                        pct=round(100 * (price / prev - 1), 2),
                        change=round(price - prev, 2),
                        source="Upstox V2",
                        asof=trade,
                        exchange="BSE" if sym == "SENSEX" else "NSE",
                        volume=volume(row.get("volume")),
                        vwap=positive(row.get("average_price")),
                    )
                if not parsed:
                    error = "Upstox returned no matching quotes with previous closes."
            except HTTPException as exc:
                error = exc.detail
            except Exception:
                error = "Upstox quote response unavailable."
                parsed = {}
            with self._lock:
                self._quotes = parsed
                self._last_error = error
                self._last_batch_at = time.monotonic()
                self.revision += 1
                return parsed

    def daily_bars(self, symbol):
        with self._lock:
            cached = self._candles.get((symbol, "days", 1))
        if cached and time.monotonic() - cached[0] < 900:
            return cached[1]
        return []

    def get_snapshot_quotes(self):
        if time.monotonic() - self._last_batch_at > (18 if market_hours() else 55):
            self.refresh_quotes()
        now = datetime.now(IST)
        with self._lock:
            raw = self._quotes.copy()
        quotes = []
        for sym in UNIVERSE_KEYS:
            if sym not in raw:
                continue
            q = raw[sym].copy()
            q["freshness"] = freshness(q["asof"], now)
            day = datetime.fromtimestamp(q["asof"], IST).date() if q["asof"] else None
            bars = [
                b for b in self.daily_bars(sym) if day and b["date"] < day.isoformat()
            ]
            q["spark"] = [b["close"] for b in bars[-36:]] + [q["price"]]
            q["historyThrough"] = bars[-1]["date"] if bars else None
            q.update(
                _compute_metrics_from_bars(bars, q["price"], q["volume"], q["vwap"])
            )
            q["eligible"] = bool(
                q["freshness"] == "Recent"
                and bars
                and deadline(bars[-1]["date"]).date() == day
                and all(
                    q[k] is not None for k in ("rsi", "macd", "rvol", "vwap", "atr")
                )
            )
            quotes.append(q)
        return quotes

    def briefing(self):
        now = datetime.now(IST)
        end = now.replace(hour=15, minute=30, second=0, microsecond=0)
        target = deadline(
            (now.date() - timedelta(days=int(now < end))).isoformat()
        ).date()
        rows = []
        available = 0
        for q in self.get_snapshot_quotes():
            if q["sector"] == "Index":
                continue
            bars = [
                b
                for b in self.daily_bars(q["symbol"])
                if b["date"] < target.isoformat()
            ]
            if not bars or deadline(bars[-1]["date"]).date() != target:
                continue
            prior = bars[-1]
            span = prior["high"] - prior["low"]
            if span <= 0:
                continue
            available += 1
            rank = 100 * (prior["close"] - prior["low"]) / span
            if 30 < rank < 70:
                continue
            bull = rank >= 70
            level = prior["high" if bull else "low"]
            status = "Awaiting session"
            observed = None
            if market_hours(now):
                status = q["freshness"]
                if status == "Recent":
                    observed = q["asof"]
                    status = (
                        "Beyond level"
                        if (q["price"] > level if bull else q["price"] < level)
                        else "Inside range"
                    )
            rows.append(
                dict(
                    symbol=q["symbol"],
                    bias="Bullish" if bull else "Bearish",
                    level=level,
                    rangeRank=rank,
                    close=prior["close"],
                    priorDate=prior["date"],
                    status=status,
                    observedAt=observed,
                    confirmedAt=None,
                    invalidatedAt=None,
                )
            )
        if not available:
            raise HTTPException(
                503, "Waiting for matching Upstox quotes and prior-session candles."
            )
        return dict(
            source="Upstox V3 daily + V2 quotes",
            session=target.isoformat(),
            coverage=available,
            rows=sorted(rows, key=lambda r: -abs(r["rangeRank"] - 50)),
        )

    def get_bars(self, symbol, unit="days", interval=1, days=120):
        sym = symbol.upper()
        cache_key = (sym, unit, interval)
        ttl = 600 if unit == "days" else 25
        with self._lock:
            cached = self._candles.get(cache_key)
            if cached and time.monotonic() - cached[0] < ttl:
                return cached[1]
        token = upstox.env_token()
        if not token or sym not in UNIVERSE_KEYS:
            return []
        today = datetime.now(IST).date()
        key = url_quote(UNIVERSE_KEYS[sym], safe="")
        base = f"{BASE_V3}/historical-candle"
        path = f"{key}/{unit}/{interval}"
        urls = [f"{base}/{path}/{today}/{today - timedelta(days=days)}"]
        if unit == "minutes":
            urls.append(f"{base}/intraday/{path}")
        unique = {}
        for url in urls:
            try:
                data = upstox._get_json(url, token, "candles")
            except HTTPException as exc:
                if exc.status_code in (401, 403, 429):
                    return []
                continue
            raw = data.get("candles") if isinstance(data, dict) else None
            if not isinstance(raw, list):
                continue
            for c in raw:
                if not isinstance(c, list) or len(c) < 6:
                    continue
                try:
                    dt = datetime.fromisoformat(c[0])
                    if dt.tzinfo is None or dt > datetime.now(IST):
                        continue
                    dt = dt.astimezone(IST)
                    op, hi, lo, cl = map(positive, c[1:5])
                    vol = volume(c[5])
                    if (
                        None in (op, hi, lo, cl, vol)
                        or not lo <= min(op, cl) <= max(op, cl) <= hi
                    ):
                        continue
                    stamp = int(dt.timestamp())
                    unique[stamp] = dict(
                        time=stamp,
                        date=dt.date().isoformat(),
                        open=op,
                        high=hi,
                        low=lo,
                        close=cl,
                        volume=int(vol),
                    )
                except (ValueError, TypeError, OverflowError):
                    continue
        bars = [unique[t] for t in sorted(unique)]
        if bars:
            with self._lock:
                self._candles[cache_key] = (time.monotonic(), bars)
                if unit == "days":
                    self.revision += 1
        return bars

    def get_intraday_or_daily_chart(self, symbol, minutes=3):
        bars = self.get_bars(symbol, "minutes", minutes, 7)[-260:]
        last = bars[-1]["time"] if bars else None
        status = "Historical"
        if market_hours():
            status = (
                "Current interval"
                if last and time.time() - last < minutes * 60 + 60
                else "Delayed"
            )
        return dict(
            bars=bars, source=f"Upstox V3 ({minutes}m)", asof=last, freshness=status
        )

    def status(self) -> dict[str, Any]:
        return {
            "active": is_active(),
            "quotes_cached": len(self._quotes),
            "candles_cached": len(self._candles),
            "revision": self.revision,
            "market_hours": market_hours(),
            "last_error": self._last_error,
        }


live = UpstoxLiveEngine()
