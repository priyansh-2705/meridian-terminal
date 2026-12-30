from datetime import datetime, timedelta
import time
import pytest
from fastapi import HTTPException
from backend import api, market_check as check, market, upstox, upstox_live

OPEN = datetime(2026, 12, 28, 9, 15, tzinfo=market.IST)
KEY = upstox_live.UNIVERSE_KEYS["RELIANCE"]
ROW = dict(
    instrument_token=KEY,
    symbol="RELIANCE",
    last_price=1250,
    ohlc={"close": 1200},
    volume=1000,
)


def test_trade_time_window():
    stamp = int(OPEN.timestamp())
    assert check.freshness(None, OPEN) == "Time unavailable"
    assert check.trade_seconds("bad") is None
    assert check.freshness(stamp, OPEN) == "Recent"
    assert check.freshness(stamp, OPEN + timedelta(seconds=61)) == "Stale"
    assert check.freshness(stamp - 1, OPEN) == "Prior trade"
    assert check.freshness(stamp + 180, OPEN) == "Check clock"
    assert not check.market_hours(OPEN.replace(day=25))
    assert not check.market_hours(OPEN.replace(hour=15, minute=30))


def test_exact_rows_and_ambiguous_symbols(monkeypatch):
    item = dict(
        segment="NSE_EQ",
        trading_symbol="M&M",
        instrument_type="EQ",
        instrument_key="NSE_EQ|INE101A01026",
    )
    assert not check.instruments([item, item])
    assert not check.instruments([{**item, "segment": "BSE_EQ"}])
    monkeypatch.setattr(check, "directory", lambda day: check.instruments([item]))
    assert upstox.lookup("dummy", "M&M") == item["instrument_key"]
    universe = {KEY: ("RELIANCE", "EQ")}
    assert not list(check.verified_rows({"a": ROW, "b": ROW}, universe))
    assert not list(check.verified_rows({"a": {**ROW, "symbol": "INFY"}}, universe))
    assert not list(check.verified_rows({"a": {**ROW, "last_price": 0}}, universe))


@pytest.fixture
def engine(monkeypatch):
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "test-only")
    monkeypatch.setattr(api.store, "read", api.store.initial)
    e = upstox_live.UpstoxLiveEngine()
    monkeypatch.setattr(upstox_live, "live", e)
    monkeypatch.setattr(upstox, "fetch", lambda *args: {"a": ROW})
    e.refresh_quotes(force=True)
    return e


def test_partial_feed_and_missing_history(engine, monkeypatch):
    snap = api.snapshot()
    assert snap["freshness"] == "Partial"
    (q,) = snap["quotes"]
    assert q["asof"] is None and q["rsi"] is None and q["atr"] is None
    assert not snap["opportunities"]
    assert api.snapshot(replay=True)["source"] == market.SOURCE
    monkeypatch.setattr(upstox, "fetch", lambda *args: {})
    engine.refresh_quotes(force=True)
    assert not api.snapshot()["quotes"]
    assert "Upstox" in api.snapshot()["source"]
    assert api.snapshot()["feedError"]
    monkeypatch.setattr(engine, "get_bars", lambda *args: [])
    with pytest.raises(HTTPException):
        api.history("RELIANCE")
    with pytest.raises(HTTPException):
        api.premarket_report()


def test_no_substitute_copilot_price(engine):
    with pytest.raises(HTTPException) as e:
        api.copilot(api.Question(question="INFY price", symbol="RELIANCE"))
    assert e.value.status_code == 503
    assert "1250" not in e.value.detail
    with pytest.raises(HTTPException):
        api.copilot(api.Question(question="price of MULTI", symbol="RELIANCE"))
    response = api.copilot(api.Question(question="price of RELIANCE", symbol="INFY"))
    assert "1,250" in response["answer"] and "RSI unavailable" in response["answer"]


def test_board_clears_rejected_batch(monkeypatch):
    b = check.Board()
    monkeypatch.setattr(check, "BATCH", 1)
    monkeypatch.setattr(
        check,
        "_catalogue",
        lambda day: ({KEY: ("RELIANCE", "EQ"), "other": ("XYZ", "EQ")}, {}, []),
    )

    def fetch(token, resource, params):
        if params["instrument_key"] == KEY:
            return {"a": ROW}
        raise HTTPException(401, "Expired")

    monkeypatch.setattr(upstox, "fetch", fetch)
    b.run("fixture")
    assert b.result["error"] == "Expired" and not b.result["rows"]


def test_previous_session_brief_and_recent_indicators(engine, monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return OPEN + timedelta(seconds=10)

    monkeypatch.setattr(upstox_live, "datetime", Clock)
    monkeypatch.setattr(
        upstox,
        "fetch",
        lambda *args: {
            "a": {
                **ROW,
                "average_price": 1245,
                "last_trade_time": int(OPEN.timestamp() * 1000),
            }
        },
    )
    engine.refresh_quotes(force=True)
    candles = [
        dict(
            date=(OPEN.date() - timedelta(days=i)).isoformat(),
            high=1220,
            low=1160,
            close=1215,
            volume=700,
        )
        for i in range(39, 3, -1)
    ]
    engine._candles[("RELIANCE", "days", 1)] = (time.monotonic(), candles)
    report = api.premarket_report()
    assert report["session"] == "2026-12-28"
    assert report["rows"][0]["priorDate"] == "2026-12-24"
    assert report["rows"][0]["level"] == 1220
    assert report["rows"][0]["status"] == "Beyond level"
    assert api.snapshot()["opportunities"][0]["symbol"] == "RELIANCE"
