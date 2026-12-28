import json

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import api, nse


@pytest.fixture
def feed(monkeypatch):
    monkeypatch.delenv("TERMINAL_API_TOKEN", raising=False)
    monkeypatch.setenv("GROWW_ACCESS_TOKEN", "private-test-token")
    monkeypatch.setattr(nse, "nse", nse.NSEClient())
    client = TestClient(api.app)
    calls, results = [], []

    def handle(req):
        assert str(req.url) in (nse.CM, nse.EOD)
        assert (
            "authorization" not in req.headers and "x-terminal-token" not in req.headers
        )
        assert "private-test-token" not in str(req.headers) + req.content.decode()
        body = json.loads(req.content)
        if body["method"] == "initialize":
            return httpx.Response(
                200,
                headers={"Mcp-Session-Id": "test"},
                json={"id": 1, "result": {"protocolVersion": nse.PROTOCOL}},
            )
        assert req.headers["mcp-session-id"] == "test"
        assert req.headers["mcp-protocol-version"] == nse.PROTOCOL
        if body["method"] == "notifications/initialized":
            return httpx.Response(202)
        assert body["method"] == "tools/call"
        calls.append(body["params"])
        result = results.pop(0)
        if isinstance(result, httpx.Response):
            return result
        event = json.dumps(
            {"id": 2, "result": {"content": [{"text": json.dumps(result)}]}}
        )
        return httpx.Response(
            200,
            headers={"Content-Type": "text/event-stream"},
            text="data: " + event + "\n\n",
        )

    real = httpx.Client
    monkeypatch.setattr(
        nse.httpx,
        "Client",
        lambda **kw: real(transport=httpx.MockTransport(handle), **kw),
    )
    yield client, calls, results
    client.close()


def test_public_quote_is_cached_and_preserves_exchange_time(feed):
    client, calls, results = feed
    results.append(
        {
            "stock": {
                "symbol": "M&M",
                "series": "EQ",
                "lastTradedPrice": 105,
                "latestTimestamp": "2026-11-11 12:22:13",
                "perChange": 0,
            }
        }
    )
    for _ in range(2):
        quote = client.get("/nse/stock?symbol=M%26M").json()
        assert quote["asof"] == "2026-11-11T12:22:13+05:30"
        assert quote["freshness"] == "Delayed" and quote["pct"] == 0
    assert calls == [{"name": "cm_get_stock_quote", "arguments": {"symbol": "M&M"}}]


def test_quote_rejects_mismatch_and_unsupported_inputs(feed):
    client, calls, results = feed
    for url in [
        "/nse/stock?symbol=X/Y",
        "/nse/history?symbol=ABC&months=4",
        "/nse/equities?prefix=*",
    ]:
        assert client.get(url).status_code == 422
    assert not calls
    results.append({"stock": {"symbol": "XYZ", "lastTradedPrice": 120}})
    assert client.get("/nse/stock?symbol=ABC").status_code == 404


def test_provider_errors_are_sanitized_and_retryable(feed):
    client, _, results = feed
    results.extend(
        [
            httpx.Response(429),
            httpx.Response(500),
            httpx.Response(200, json={"id": 2, "error": "sensitive response"}),
            {"indices": {"sectoral": [{"indexName": "NIFTY IT", "last": 39000}]}},
        ]
    )
    for status in (429, 503, 502, 200):
        response = client.get("/nse/indices")
        assert response.status_code == status
        assert "sensitive" not in response.text
    assert response.json()["freshness"] == "Unknown"


def test_equity_list_is_bounded_and_filtered(feed):
    client, calls, results = feed
    results.append(
        {
            "stocks": [{"symbol": "INFY", "lastTradedPrice": 100}]
            + [{"symbol": "TCS", "lastTradedPrice": 1}] * 499
        }
    )
    data = client.get("/nse/equities?prefix=INF").json()
    assert calls[0]["arguments"] == {"symbolFilter": "INF", "limit": 500}
    assert data["capped"] and [r["symbol"] for r in data["stocks"]] == ["INFY"]


def test_candles_sorted_with_ex_dates_and_unadjusted_move(feed):
    client, _, results = feed

    def candle(day, p):
        return {
            "date": day,
            "symbol": "ABC",
            "low": p,
            "open": p,
            "close": p,
            "high": p,
        }

    results.extend(
        [
            {
                "symbol": "ABC",
                "data": [candle("2026-11-12", 50), candle("2026-11-11", 100)],
            },
            {
                "symbol": "ABC",
                "actions": [{"exDate": "2026-11-12", "purpose": "Split"}],
            },
        ]
    )
    data = client.get("/nse/history?symbol=ABC").json()
    assert data["freshness"] == "End of day" and data["asof"] == "2026-11-12"
    assert [bar["close"] for bar in data["bars"]] == [100, 50]
    assert data["largeMoves"] == [data["actions"][0]["date"]]


def test_history_rejects_corrupt_candles_and_warns_on_missing_actions(feed):
    client, _, results = feed
    bar = {
        "date": "2026-11-11",
        "symbol": "ABC",
        "open": 100,
        "close": 110,
        "high": 111,
        "low": 98,
    }
    results.extend(
        [
            {"symbol": "ABC", "data": [dict(bar, high=90)]},
            {"symbol": "ABC", "data": [bar]},
            httpx.Response(503),
        ]
    )
    assert client.get("/nse/history?symbol=ABC&months=1").status_code == 502
    data = client.get("/nse/history?symbol=ABC&months=2").json()
    assert data["actionError"] and len(data["bars"]) == 1
