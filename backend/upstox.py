"""Read-only Upstox Analytics Token & per-tab session support.

Supports TWO strictly read-only modes (zero order-placement endpoints):
  1. Server env / hidden prompt (`UPSTOX_ANALYTICS_TOKEN`) via `npm.cmd run upstox`
  2. Per-tab, in-memory browser session (`X-Upstox-Session`) via POST /upstox/connect

Allowlisted endpoints only:
  - v2 /market-quote/quotes & /instruments/search
  - v2 /portfolio/long-term-holdings, /portfolio/short-term-positions, /user/get-funds-and-margin
  - v3 /historical-candle/{instrumentKey}/{unit}/{interval}/{to_date}/{from_date}
"""

import os
import re
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from threading import Lock
from typing import Literal
from urllib.parse import quote as url_quote

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool

from .market import IST
from .nse import SYMBOL, number, positive

router = APIRouter(prefix="/upstox", tags=["Upstox read-only"])
BASE_V2 = "https://api.upstox.com/v2"
BASE_V3 = "https://api.upstox.com/v3"
PATHS = {
    "quote": "/market-quote/quotes",
    "search": "/instruments/search",
    "holdings": "/portfolio/long-term-holdings",
    "positions": "/portfolio/short-term-positions",
    "funds": "/user/get-funds-and-margin",
}
KNOWN_KEYS = {
    "NIFTY50": "NSE_INDEX|Nifty 50",
    "RELIANCE": "NSE_EQ|INE002A01018",
    "AMBUJACEM": "NSE_EQ|INE079A01024",
    "HDFCBANK": "NSE_EQ|INE040A01034",
    "ICICIBANK": "NSE_EQ|INE090A01021",
    "INFY": "NSE_EQ|INE009A01021",
    "TCS": "NSE_EQ|INE467B01029",
    "INDOTECH": "NSE_EQ|INE332H01014",
}
IDLE = 1800
lock = Lock()
sessions: dict[str, tuple[str, float]] = {}


def env_token() -> str:
    return (os.getenv("UPSTOX_ANALYTICS_TOKEN") or "").strip()


def env_configured() -> bool:
    return bool(env_token())


def clear_expired():
    with lock:
        for sid, (_, deadline) in list(sessions.items()):
            if deadline <= time.monotonic():
                del sessions[sid]


def forget(sid: str):
    with lock:
        sessions.pop(sid, None)


def grant(token: str) -> str:
    clear_expired()
    with lock:
        if len(sessions) >= 8:
            del sessions[min(sessions, key=lambda k: sessions[k][1])]
        sid = secrets.token_urlsafe(32)
        sessions[sid] = (token, time.monotonic() + IDLE)
    return sid


def resolve_token(request: Request) -> tuple[str | None, str]:
    """Use per-tab session if supplied, otherwise fall back to server UPSTOX_ANALYTICS_TOKEN."""
    sid = request.headers.get("x-upstox-session", "").strip()
    if sid:
        with lock:
            token, deadline = sessions.get(sid, (None, 0.0))
            if not token or deadline <= time.monotonic():
                sessions.pop(sid, None)
                raise HTTPException(
                    401,
                    "Local Upstox session ended. Reconnect with a valid Analytics Token.",
                )
            sessions[sid] = (token, time.monotonic() + IDLE)
        return sid, token
    tok = env_token()
    if tok:
        return None, tok
    raise HTTPException(
        401,
        "No Upstox token loaded. Start with `npm.cmd run upstox` or connect a read-only Analytics Token here.",
    )


def _get_json(url: str, token: str, label: str, params=None):
    try:
        response = httpx.get(
            url,
            params=params,
            headers={"Accept": "application/json", "Authorization": "Bearer " + token},
            timeout=10,
            follow_redirects=False,
            trust_env=False,
        )
        if response.status_code == 401:
            raise HTTPException(
                401,
                "Upstox rejected this token. Check the token and its expiry. For a new token restart with npm.cmd run upstox.",
            )
        if response.status_code == 403:
            raise HTTPException(
                403,
                "Upstox denied this read. Check the token permissions and any static IP requirement (account reads require static IP on Analytics Tokens).",
            )
        if response.status_code == 429:
            raise HTTPException(
                429, "Upstox rate limit reached. Wait before refreshing."
            )
        if response.status_code != 200:
            raise HTTPException(
                502, f"Upstox {label} request failed (HTTP {response.status_code})."
            )
        body = response.json()
    except httpx.HTTPError:
        raise HTTPException(
            503, "Upstox is unreachable. Check connectivity and retry."
        ) from None
    except (TypeError, ValueError):
        raise HTTPException(502, "Upstox returned unreadable data.") from None
    if not isinstance(body, dict) or body.get("status") != "success":
        raise HTTPException(502, "Upstox did not return a success payload.")
    return body.get("data")


def fetch(token: str, resource: str, params=None):
    data = _get_json(BASE_V2 + PATHS[resource], token, resource, params=params)
    if not isinstance(data, (list, dict)):
        raise HTTPException(502, "Upstox did not return the requested data.")
    return data


def lookup(token: str, symbol: str) -> str:
    if symbol in KNOWN_KEYS:
        return KNOWN_KEYS[symbol]
    from .market_check import directory

    try:
        entries = directory(datetime.now(IST).date())
        for key, (ticker, _) in entries.items():
            if ticker == symbol:
                return key
    except (OSError, httpx.HTTPError, ValueError, EOFError):
        pass
    rows = fetch(
        token,
        "search",
        {"query": symbol, "exchanges": "NSE", "segments": "EQ", "records": 20},
    )
    keys = {
        row["instrument_key"]
        for row in rows
        if isinstance(row, dict)
        and row.get("segment") == "NSE_EQ"
        and row.get("trading_symbol") == symbol
        and isinstance(row.get("instrument_key"), str)
        and re.fullmatch(r"NSE_EQ\|[A-Z0-9]{12}", row["instrument_key"])
    }
    if len(keys) != 1:
        raise HTTPException(
            404,
            "No unique NSE equity match in Upstox. Check the exact trading symbol.",
        )
    return keys.pop()


def stamp() -> str:
    return datetime.now(IST).isoformat(timespec="seconds")


def quote_for(token: str, symbol: str) -> dict:
    key = lookup(token, symbol)
    data = fetch(token, "quote", {"instrument_key": key})
    matches = (
        [
            r
            for r in data.values()
            if isinstance(r, dict)
            and r.get("instrument_token") == key
            and r.get("symbol") == symbol
        ]
        if isinstance(data, dict)
        else []
    )
    if len(matches) != 1 or not positive(matches[0].get("last_price")):
        raise HTTPException(502, "Upstox did not return a matching NSE price.")
    row = matches[0]
    ohlc = row.get("ohlc") if isinstance(row.get("ohlc"), dict) else {}
    from .market_check import trade_seconds, freshness, previous_close

    ts = trade_seconds(row.get("last_trade_time"))
    trade = datetime.fromtimestamp(ts, IST).isoformat() if ts else None
    return {
        "source": "Upstox V2",
        "exchange": "NSE",
        "instrumentKey": key,
        "symbol": symbol,
        "price": row["last_price"],
        "change": number(row.get("net_change")),
        "volume": number(row.get("volume")),
        "trade": trade,
        "status": freshness(ts),
        "retrieved": stamp(),
        "close": previous_close(row),
        "average": positive(row.get("average_price")),
        "ceiling": positive(row.get("upper_circuit_limit")),
        "floor": positive(row.get("lower_circuit_limit")),
        **{k: positive(ohlc.get(k)) for k in ("open", "high", "low")},
    }


def history_for(
    token: str,
    symbol: str,
    unit: str = "days",
    interval: int = 1,
    months: int = 6,
) -> dict:
    key = lookup(token, symbol)
    to_d = date.today()
    from_d = to_d - timedelta(days=max(7, months * 31))
    encoded = url_quote(key, safe="")
    url = f"{BASE_V3}/historical-candle/{encoded}/{unit}/{interval}/{to_d.isoformat()}/{from_d.isoformat()}"
    data = _get_json(url, token, "historical-candle")
    raw_candles = data.get("candles") if isinstance(data, dict) else None
    if not isinstance(raw_candles, list):
        raise HTTPException(502, "Upstox returned no candle history list.")
    bars = []
    for c in raw_candles:
        if not isinstance(c, list) or len(c) < 6:
            continue
        o, h, l, cl = positive(c[1]), positive(c[2]), positive(c[3]), positive(c[4])
        if None in (o, h, l, cl):
            continue
        bars.append(
            {
                "time": str(c[0])[:19],
                "open": o,
                "high": h,
                "low": l,
                "close": cl,
                "volume": int(number(c[5]) or 0),
            }
        )
    bars.sort(key=lambda b: b["time"])
    return {
        "source": "Upstox Historical V3",
        "symbol": symbol,
        "instrumentKey": key,
        "unit": unit,
        "interval": interval,
        "count": len(bars),
        "from": bars[0]["time"] if bars else None,
        "to": bars[-1]["time"] if bars else None,
        "retrieved": stamp(),
        "bars": bars[-250:],
    }


@router.get("/status")
def status(request: Request):
    sid = request.headers.get("x-upstox-session", "").strip()
    has_session = False
    if sid:
        with lock:
            tok, deadline = sessions.get(sid, (None, 0.0))
            has_session = bool(tok and deadline > time.monotonic())
    return {
        "envConfigured": env_configured(),
        "sessionActive": has_session,
        "readOnly": True,
    }


@router.post("/connect")
async def connect(request: Request):
    # Read raw bytes to prevent framework validation errors from reflecting credentials.
    raw = await request.body()
    if len(raw) > 8200:
        raise HTTPException(400, "Enter only the Upstox Analytics Token.")
    raw = raw.strip()
    if raw[:7].lower() == b"bearer ":
        raw = raw[7:].strip()
    if not re.fullmatch(rb"[A-Za-z0-9_.~+/=-]{16,8192}", raw) or b"..." in raw:
        raise HTTPException(
            400, "Paste the complete Upstox Analytics Token, without quotes or spaces."
        )
    token = raw.decode("ascii")
    quote = await run_in_threadpool(quote_for, token, "RELIANCE")
    forget(request.headers.get("x-upstox-session", ""))
    return {"session": grant(token), "quote": quote}


@router.post("/disconnect")
def disconnect(request: Request):
    forget(request.headers.get("x-upstox-session", ""))
    return {"connected": False}


@router.get("/quote")
def quote(request: Request, symbol: str = Query(pattern=SYMBOL)):
    sid, token = resolve_token(request)
    try:
        return quote_for(token, symbol)
    except HTTPException as exc:
        if exc.status_code == 401 and sid:
            forget(sid)
        raise


@router.get("/history")
def history(
    request: Request,
    symbol: str = Query(pattern=SYMBOL),
    unit: Literal["minutes", "hours", "days", "weeks"] = "days",
    interval: int = Query(default=1, ge=1, le=300),
    months: int = Query(default=6, ge=1, le=60),
):
    sid, token = resolve_token(request)
    try:
        return history_for(token, symbol, unit=unit, interval=interval, months=months)
    except HTTPException as exc:
        if exc.status_code == 401 and sid:
            forget(sid)
        raise


def account_part(token: str, kind: str):
    data = fetch(token, kind)
    if kind == "funds":
        equity = data.get("equity") if isinstance(data, dict) else None
        if (
            not isinstance(equity, dict)
            or number(equity.get("available_margin")) is None
        ):
            raise HTTPException(502, "Equity margin is missing from the response.")
        return {
            "available": equity["available_margin"],
            "used": number(equity.get("used_margin")),
        }
    if not isinstance(data, list):
        raise HTTPException(502, "Unexpected portfolio format.")
    result = []
    for row in data:
        if not isinstance(row, dict) or number(row.get("quantity")) is None:
            raise HTTPException(502, "Incomplete portfolio data.")
        name = row.get("trading_symbol") or row.get("tradingsymbol")
        if not isinstance(name, str) or not name:
            raise HTTPException(502, "Missing portfolio symbol.")
        result.append(
            {
                "symbol": name[:80],
                "exchange": str(row.get("exchange") or "")[:12],
                "product": str(row.get("product") or "")[:10],
                "quantity": row["quantity"],
                "average": number(row.get("average_price")),
                "last": number(row.get("last_price")),
                "pnl": number(row.get("pnl")),
            }
        )
    return result


@router.get("/account")
def account(request: Request):
    sid, token = resolve_token(request)
    results: dict = {"errors": {}}
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = {
            kind: pool.submit(account_part, token, kind)
            for kind in ("funds", "holdings", "positions")
        }
        for kind, job in jobs.items():
            try:
                results[kind] = job.result()
            except HTTPException as exc:
                if exc.status_code == 401 and sid:
                    forget(sid)
                    raise
                results["errors"][kind] = exc.detail
    return {**results, "retrieved": stamp()}
