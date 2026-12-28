"""Read-only public NSE MCP tools for the informational market view."""

import itertools
import json
import math
import time
from collections import OrderedDict
from datetime import date, datetime
from threading import Lock

import httpx
from fastapi import APIRouter, HTTPException, Query

from .market import IST

router = APIRouter(prefix="/nse", tags=["NSE research"])
CM = "https://mcp.nseindia.in/cmmkt/mcp"
EOD = "https://mcp.nseindia.in/bhavcopy/cm/mcp"
PROTOCOL = "2025-06-18"
SYMBOL = r"^[A-Z0-9][A-Z0-9&.-]{0,29}$"


def rpc(client, url, method, params, request_id=None):
    message = {"jsonrpc": "2.0", "method": method, "params": params}
    if request_id is not None:
        message["id"] = request_id
    response = client.post(url, json=message)
    if response.status_code == 429:
        raise HTTPException(
            429, "NSE request limit reached. Please wait before refreshing."
        )
    response.raise_for_status()
    if request_id is None:
        return None
    if response.headers.get("content-type", "").startswith("text/event-stream"):
        events = response.text.replace("\r\n", "\n").split("\n\n")
        messages = (
            "\n".join(
                line[5:].strip()
                for line in event.splitlines()
                if line.startswith("data:")
            )
            for event in events
        )
        body = next(
            (
                item
                for text in messages
                if text and (item := json.loads(text)).get("id") == request_id
            ),
            None,
        )
    else:
        body = response.json()
    if (
        not isinstance(body, dict)
        or body.get("id") != request_id
        or not isinstance(body.get("result"), dict)
    ):
        raise ValueError("Invalid MCP response")
    if method == "initialize":
        if session := response.headers.get("mcp-session-id"):
            client.headers["Mcp-Session-Id"] = session
        if body["result"].get("protocolVersion") != PROTOCOL:
            raise ValueError("Unsupported protocol version")
        client.headers["MCP-Protocol-Version"] = PROTOCOL
    return body["result"]


class NSEClient:
    """Cache public data briefly and coalesce simultaneous refreshes of a tool."""

    def __init__(self):
        self._cache = OrderedDict()
        self._lock = Lock()
        self._locks = [Lock() for _ in range(16)]

    def call(self, url, name, arguments, ttl=60):
        key = (url, name, tuple(sorted(arguments.items())))
        with self._locks[hash(key) % len(self._locks)]:
            with self._lock:
                cached = self._cache.get(key)
                if cached and cached[0] > time.monotonic():
                    return cached[1]
            try:
                with httpx.Client(
                    timeout=6,
                    follow_redirects=False,
                    headers={
                        "Accept": "application/json, text/event-stream",
                    },
                ) as client:
                    rpc(
                        client,
                        url,
                        "initialize",
                        {
                            "protocolVersion": PROTOCOL,
                            "capabilities": {},
                            "clientInfo": {"name": "Meridian", "version": "0.1.0"},
                        },
                        1,
                    )
                    rpc(client, url, "notifications/initialized", {})
                    result = rpc(
                        client,
                        url,
                        "tools/call",
                        {"name": name, "arguments": arguments},
                        2,
                    )
                if result.get("isError"):
                    raise ValueError("Tool failed")
                payload = result.get("structuredContent")
                if payload is None:
                    payload = json.loads(result["content"][0]["text"])
                if not isinstance(payload, dict) or payload.get("error"):
                    if (
                        name in ("cm_get_stock_quote", "get_stock_history")
                        and "not found" in str(payload).lower()
                    ):
                        raise HTTPException(
                            404,
                            "NSE could not find this symbol. Check its exchange ticker.",
                        )
                    raise ValueError("Invalid tool output")
            except httpx.HTTPError:
                raise HTTPException(
                    503, "NSE MCP is unreachable. Check your connection and retry."
                ) from None
            except (ValueError, TypeError, KeyError, IndexError, AttributeError):
                raise HTTPException(
                    502, "NSE MCP returned no usable data for this request."
                ) from None
            with self._lock:
                self._cache[key] = (time.monotonic() + ttl, payload)
                self._cache.move_to_end(key)
                if len(self._cache) > 128:
                    self._cache.popitem(last=False)
            return payload


nse = NSEClient()


def number(value):
    if type(value) in (float, int) and abs(value) <= 2**53 - 1 and math.isfinite(value):
        return value
    return None


def volume(value):
    return value if number(value) is not None and value >= 0 else None


def positive(value):
    return value if number(value) is not None and value > 0 else None


def timestamp(value):
    if not isinstance(value, str):
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%d-%b-%Y %H:%M:%S"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=IST).isoformat()
        except ValueError:
            pass
    try:
        dt = datetime.fromisoformat(value)
        return dt.astimezone(IST).isoformat() if dt.tzinfo else None
    except ValueError:
        return None


def published_date(value):
    try:
        return date.fromisoformat(value).isoformat()
    except (ValueError, TypeError):
        return None


def metadata(data, asof, *, daily=False):
    warning = data.get("warning")
    return {
        "source": "NSE Bhavcopy MCP" if daily else "NSE CM Market MCP",
        "asof": asof,
        "freshness": ("End of day" if daily else "Delayed") if asof else "Unknown",
        "warning": warning[:500] if isinstance(warning, str) else None,
    }


def rows(data, key):
    items = data.get(key)
    if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
        raise HTTPException(502, "NSE returned an unexpected data format.")
    return items


@router.get("/indices")
def indices():
    data = nse.call(CM, "cm_get_live_indices", {"group": "all", "nameFilter": ""})
    groups = data.get("indices")
    if not isinstance(groups, dict):
        raise HTTPException(502, "NSE index data is unavailable.")
    items = []
    for group in groups:
        for item in rows(groups, group):
            if isinstance(item.get("indexName"), str) and positive(item.get("last")):
                items.append(
                    {
                        "name": item["indexName"],
                        "group": group,
                        "price": item["last"],
                        "pct": number(item.get("percChange")),
                        "change": number(item.get("change")),
                    }
                )
    if not items:
        raise HTTPException(502, "NSE returned no indices.")
    return {**metadata(data, timestamp(data.get("nseTimestamp"))), "indices": items}


def equity_row(row):
    price = positive(row.get("lastTradedPrice"))
    if not price or not isinstance(row.get("symbol"), str):
        return None
    return {
        "symbol": row["symbol"],
        "series": row.get("series") if isinstance(row.get("series"), str) else "",
        "price": price,
        "pct": number(row.get("perChange")),
        "volume": volume(row.get("volume")),
        "open": positive(row.get("openPrice")),
        "high": positive(row.get("highPrice")),
        "low": positive(row.get("lowPrice")),
        "previous": positive(row.get("preClosePrice")),
        "asof": timestamp(row.get("latestTimestamp")),
    }


@router.get("/equities")
def equities(prefix: str = Query("", pattern=r"^[A-Z0-9&.-]{0,30}$")):
    data = nse.call(CM, "cm_get_equity_stocks", {"limit": 500, "symbolFilter": prefix})
    stocks = rows(data, "stocks")
    valid = [
        item
        for row in stocks
        if (item := equity_row(row)) and item["symbol"].startswith(prefix)
    ]
    return {
        **metadata(data, timestamp(data.get("updatedAt"))),
        "stocks": valid,
        "capped": len(stocks) >= 500,
    }


@router.get("/stock")
def stock(symbol: str = Query(pattern=SYMBOL)):
    from . import upstox, upstox_live

    if upstox_live.is_active():
        try:
            uq = upstox.quote_for(upstox.env_token(), symbol)
            prev = uq.get("close") or uq["price"]
            pct = ((uq["price"] - prev) / prev) * 100.0 if prev else 0.0
            return {
                "source": "Upstox V2 Live",
                "asof": uq["trade"] or uq["retrieved"],
                "freshness": "Live" if upstox_live._is_market_hours() else "Last close",
                "warning": None,
                "symbol": symbol,
                "series": "EQ",
                "price": uq["price"],
                "pct": round(pct, 2),
                "volume": uq.get("volume"),
                "open": uq.get("open"),
                "high": uq.get("high"),
                "low": uq.get("low"),
                "previous": prev,
            }
        except HTTPException:
            pass
    data = nse.call(CM, "cm_get_stock_quote", {"symbol": symbol})
    row = data.get("stock")
    item = equity_row(row) if isinstance(row, dict) else None
    if not item or item["symbol"] != symbol:
        raise HTTPException(
            404, "NSE has no matching quote. Check the cash-market symbol."
        )
    return {**metadata(data, item["asof"]), **item}


@router.get("/movers")
def movers():
    data = nse.call(
        CM, "nse_get_market_movers", {"indexName": "allSec", "limit": 15}, ttl=300
    )
    result = {}
    for group in ("gainers", "losers"):
        items = []
        for row in rows(data, group):
            if (
                isinstance(row.get("symbol"), str)
                and positive(row.get("ltp"))
                and number(row.get("perChange")) is not None
            ):
                items.append(
                    {
                        "symbol": row["symbol"],
                        "price": row["ltp"],
                        "pct": row["perChange"],
                        "series": row.get("series"),
                    }
                )
        result[group] = {
            **metadata(data, timestamp(data.get(group + "UpdatedAt"))),
            "stocks": items,
        }
    return result


@router.get("/breadth")
def breadth():
    data = nse.call(EOD, "get_market_breadth", {}, ttl=900)
    counts = {key: data.get(key) for key in ("advances", "declines", "unchanged")}
    if not all(type(v) is int and v >= 0 for v in counts.values()) or not sum(
        counts.values()
    ):
        raise HTTPException(502, "NSE breadth data is unavailable.")
    return {**metadata(data, published_date(data.get("date")), daily=True), **counts}


@router.get("/history")
def history(symbol: str = Query(pattern=SYMBOL), months: int = Query(3, ge=1, le=3)):
    ordered, stamp = daily_bars(symbol, months)
    return with_actions(symbol, ordered, stamp)


def daily_bars(symbol: str, months: int, end_date: str = "today"):
    data = nse.call(
        EOD,
        "get_stock_history",
        {"symbol": symbol, "months": months, "endDate": end_date},
        ttl=900 if end_date == "today" else 86400,
    )
    if data.get("symbol") != symbol:
        raise HTTPException(502, "NSE returned a different history symbol.")
    bars = {}
    same_day = set()
    for row in rows(data, "data"):
        day = published_date(row.get("date"))
        if not day or row.get("symbol") != symbol:
            raise HTTPException(502, "NSE returned inconsistent daily history.")
        # Optional same-day settlement trades are a separate series.
        if row.get("series") == "T0":
            same_day.add(day)
            continue
        bar = {k: positive(row.get(k)) for k in ("open", "high", "low", "close")}
        if not all(bar.values()) or not (
            bar["low"]
            <= min(bar["open"], bar["close"])
            <= max(bar["open"], bar["close"])
            <= bar["high"]
        ):
            raise HTTPException(502, "NSE returned an invalid daily candle.")
        if day in bars:
            raise HTTPException(502, "NSE returned multiple series for a trading date.")
        qty = volume(row.get("volume"))
        turnover = positive(row.get("totalTradedValue"))
        vwap = turnover / qty if turnover and qty else None
        if vwap is not None and not bar["low"] <= vwap <= bar["high"]:
            vwap = None
        bars[day] = {"time": day, "volume": qty, "vwap": vwap, **bar}
    if not bars:
        raise HTTPException(404, "No published daily candles for this symbol.")
    ordered = sorted(bars.values(), key=lambda b: b["time"])
    stamp = metadata(data, ordered[-1]["time"], daily=True)
    stamp["missingRegular"] = sorted(same_day.difference(bars))
    return ordered, stamp


def with_actions(symbol, ordered, stamp):
    actions = []
    action_error = None
    try:
        events = nse.call(EOD, "get_corporate_actions", {"symbol": symbol}, ttl=3600)
        if events.get("symbol") != symbol:
            raise HTTPException(502, "NSE returned a different action symbol.")
        for action in rows(events, "actions"):
            day = published_date(action.get("exDate"))
            if day and isinstance(action.get("purpose"), str):
                actions.append({"date": day, "purpose": action["purpose"][:350]})
    except HTTPException:
        action_error = "Corporate actions could not be verified. Prices are unadjusted."
    large_moves = [
        b["time"]
        for a, b in itertools.pairwise(ordered)
        if b["close"] < a["close"] * 0.8
    ]
    return {
        **stamp,
        "symbol": symbol,
        "bars": ordered,
        "actions": sorted(actions, key=lambda row: row["date"], reverse=True),
        "actionError": action_error,
        "largeMoves": large_moves,
    }
