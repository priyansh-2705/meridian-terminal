import json
import time
from datetime import date
from fastapi.testclient import TestClient
import pytest
from backend import api, upstox_ticks as ticks

NOW = 1798108183947
KEY = "NSE_EQ|INE002A01018"
KEYS = {KEY: "RELIANCE", "NSE_INDEX|Nifty 50": "NIFTY"}


def frame(key=KEY, price=123, stamp=NOW, sent=NOW):
    message = ticks.Message(sent=sent)
    trade = message.feeds.add(key=key).value.trade
    trade.price = price
    trade.timestamp = stamp
    trade.previous = 121
    return message.SerializeToString()


def test_decode_and_freshness():
    assert ticks.decode(frame(), KEYS, NOW) == {"RELIANCE": (123, NOW, 121)}
    assert (
        ticks.decode(frame(key="NSE_INDEX|Nifty 50", stamp=0), KEYS, NOW)["NIFTY"][1]
        == NOW
    )
    for packet in (
        frame(key="bad"),
        frame(price=0),
        frame(price=float("nan")),
        frame(stamp=0),
        frame(stamp=NOW + 6000),
        frame(sent=NOW - 31000),
    ):
        assert ticks.decode(packet, KEYS, NOW) == {}


def test_rate_independent_cache_and_timeout(monkeypatch):
    monkeypatch.setattr(ticks.upstox, "env_configured", lambda: True)
    monkeypatch.setattr(ticks.market_check, "market_hours", lambda *args: True)
    prices = ticks.Prices()
    prices.thread = type("Worker", (), {"is_alive": lambda _: True})()
    prices.update(ticks.decode(frame(), KEYS, NOW))
    prices.update(ticks.decode(frame(price=50, stamp=NOW - 1000), KEYS, NOW))
    assert prices.read()["ticks"]["RELIANCE"][0] == 123
    prices.last_data = time.monotonic() - 12
    assert prices.read() == {"state": "Delayed", "ticks": {}}
    prices.close()
    assert not prices.ticks


def test_no_credentials_or_stream_out_of_session(monkeypatch):
    monkeypatch.setattr(ticks.upstox, "env_token", lambda: "test-secret")
    monkeypatch.setattr(ticks.market_check, "market_hours", lambda *args: False)
    response = TestClient(api.app).get("/upstox/ticks")
    assert response.json() == {"state": "Outside session", "ticks": {}}
    assert response.headers["cache-control"] == "no-store"
    assert "test-secret" not in response.text


def test_feed_directory_and_binary_chunks(monkeypatch):
    monkeypatch.setattr(
        ticks.market_check,
        "directory",
        lambda day: {f"k{i}": (f"NAME{i}", "EQ") for i in range(3258)},
    )
    keys = ticks.instruments(date(2026, 12, 28))
    messages = []
    ticks.subscribe(
        type("Socket", (), {"send": lambda _, msg: messages.append(msg)})(), keys
    )
    requested = []
    for frame_bytes in messages:
        assert isinstance(frame_bytes, bytes)
        msg = json.loads(frame_bytes)
        assert msg["method"] == "sub" and msg["data"]["mode"] == "ltpc"
        assert len(msg["data"]["instrumentKeys"]) <= 500
        requested += msg["data"]["instrumentKeys"]
    assert requested == list(keys)


def test_invalid_endpoint_denied(monkeypatch):
    monkeypatch.setattr(
        ticks.upstox,
        "_get_json",
        lambda *args: {"authorized_redirect_uri": "wss://other.example/feed"},
    )
    with pytest.raises(ValueError):
        ticks.open_stream("fixture")
