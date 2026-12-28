"""On-demand Groww cash quotes. Authentication and market data only."""

import hashlib
import os
import time
from datetime import datetime
from email.utils import parsedate_to_datetime
from threading import Lock

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .market import EQUITIES, IST

BASE_URL = "https://api.groww.in/v1"


class QuotePayload(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    last_price: float = Field(gt=0, strict=True)
    last_trade_time: int | None = Field(
        default=None, ge=0, le=4102444800000, strict=True
    )
    day_change_perc: float | None = Field(default=None, strict=True)
    volume: int | None = Field(default=None, ge=0, strict=True)


def configured():
    return bool(
        os.getenv("GROWW_ACCESS_TOKEN")
        or (os.getenv("GROWW_API_KEY") and os.getenv("GROWW_API_SECRET"))
    )


def clock_out_of_sync(response):
    try:
        server_time = parsedate_to_datetime(response.headers["date"])
        return abs(time.time() - server_time.timestamp()) > 600
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        return False


def read_response(response, *, auth=False, direct=False):
    stage = "Groww sign-in" if auth else "Groww quote"
    status = response.status_code
    try:
        data = response.json()
    except ValueError:
        data = None
    if not isinstance(data, dict):
        data = {}
    if status == 200 and data and data.get("status") != "FAILURE":
        return data

    # Only expose documented identifiers. Upstream messages can contain secrets.
    error = data.get("error")
    code = error.get("code") if isinstance(error, dict) else None
    context = f"HTTP {status}"
    if code in ("GA000", "GA001", "GA003", "GA004", "GA005", "GA006", "GA007"):
        context += f", {code}"
    prefix = f"{stage} failed ({context}). "
    if status == 429:
        raise HTTPException(
            429, prefix + "Rate limit reached. Wait one minute before retrying."
        )
    if status >= 500 or code in ("GA000", "GA003"):
        raise HTTPException(502, prefix + "Groww is unavailable. Try again later.")
    if auth and (status in (400, 401, 403) or data.get("status") == "FAILURE"):
        if clock_out_of_sync(response):
            raise HTTPException(
                403,
                prefix
                + "Your computer clock differs from the server by over 10 minutes. Sync Windows date and time, then retry.",
            )
        raise HTTPException(
            403,
            prefix
            + "Approve today's API key in Groww. If already approved, restart with the matching key and secret. The quote request was never sent.",
        )
    if not auth and status == 401:
        fix = (
            "Restart with a fresh Groww access token."
            if direct
            else "Check today's key approval, then retry after one minute to renew the session."
        )
        raise HTTPException(403, prefix + "Groww rejected the session token. " + fix)
    if not auth and (status == 403 or code == "GA005"):
        session = (
            "A daily token was supplied." if direct else "Groww issued a session token."
        )
        raise HTTPException(
            403,
            prefix
            + session
            + " Check whether your Groww plan includes the Live Data API. The free trial excludes quotes.",
        )
    if not auth and code in ("GA001", "GA004"):
        raise HTTPException(
            422, prefix + "Check the NSE cash symbol or try a different instrument."
        )
    raise HTTPException(502, prefix + "No usable response. Retry later.")


class GrowwQuotes:
    def __init__(self):
        self._lock = Lock()
        self._token = None
        self._expires = 0
        self._next_auth = 0
        self._next_quote = 0

    def _access_token(self, client):
        direct = os.getenv("GROWW_ACCESS_TOKEN")
        if direct:
            return direct
        now = time.time()
        if self._token and now < self._expires:
            return self._token
        if time.monotonic() < self._next_auth:
            raise HTTPException(
                429, "Wait one minute before retrying Groww authentication."
            )
        self._next_auth = time.monotonic() + 60
        timestamp = str(int(now))
        checksum = hashlib.sha256(
            (os.environ["GROWW_API_SECRET"] + timestamp).encode()
        ).hexdigest()
        response = client.post(
            BASE_URL + "/token/api/access",
            headers={"Authorization": "Bearer " + os.environ["GROWW_API_KEY"]},
            json={"key_type": "approval", "timestamp": timestamp, "checksum": checksum},
        )
        data = read_response(response, auth=True)
        token = data.get("token")
        if (
            data.get("isActive") is False
            or not isinstance(token, str)
            or not token.strip()
        ):
            raise HTTPException(
                403,
                "Groww sign-in returned no active token. Approve today's API key and retry.",
            )
        try:
            expiry = datetime.fromisoformat(data["expiry"])
            if expiry.tzinfo is None:
                expiry = expiry.replace(tzinfo=IST)
            self._expires = expiry.timestamp()
        except (KeyError, ValueError, TypeError, OverflowError, OSError):
            raise HTTPException(
                502, "Groww returned an invalid token expiry."
            ) from None
        if self._expires <= time.time():
            raise HTTPException(
                403, "Groww session expired. Renew your daily approval."
            )
        self._token = token
        return token

    def snapshot(self, symbol: str):
        if symbol not in EQUITIES:
            raise HTTPException(404, "Choose a supported NSE equity.")
        if not configured():
            raise HTTPException(
                503, "Start Meridian with npm run groww to enter your credentials."
            )
        with self._lock:
            if time.monotonic() < self._next_quote:
                raise HTTPException(
                    429, "Please wait before requesting another Groww quote."
                )
            self._next_quote = time.monotonic() + 1
            try:
                with httpx.Client(
                    timeout=8,
                    follow_redirects=False,
                    headers={"Accept": "application/json", "X-API-VERSION": "1.0"},
                ) as client:
                    token = self._access_token(client)
                    response = client.get(
                        BASE_URL + "/live-data/quote",
                        headers={"Authorization": "Bearer " + token},
                        params={
                            "exchange": "NSE",
                            "segment": "CASH",
                            "trading_symbol": symbol,
                        },
                    )
            except (httpx.HTTPError, UnicodeError):
                raise HTTPException(
                    502, "Could not reach Groww. Check your connection and credentials."
                ) from None
            if response.status_code == 401:
                self._token = None
            if response.status_code == 429:
                self._next_quote = time.monotonic() + 60
            data = read_response(response, direct=bool(os.getenv("GROWW_ACCESS_TOKEN")))
        if data.get("status") != "SUCCESS":
            raise HTTPException(
                502, "Groww returned no quote. Check the symbol and data subscription."
            )
        try:
            q = QuotePayload.model_validate(data.get("payload"))
        except ValidationError:
            raise HTTPException(
                502, "Groww returned an incomplete or invalid quote."
            ) from None
        now = time.time()
        last = q.last_trade_time
        freshness = "Unknown"
        if last and last >= 1_000_000_000_000 and last <= now * 1000:
            freshness = "Fresh" if now - last / 1000 <= 60 else "Stale"
        else:
            last = None
        return dict(
            source="Groww",
            exchange="NSE",
            symbol=symbol,
            price=q.last_price,
            changePct=q.day_change_perc,
            volume=q.volume,
            lastTradeMs=last,
            fetchedMs=int(now * 1000),
            freshness=freshness,
        )


quotes = GrowwQuotes()
