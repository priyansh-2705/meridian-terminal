"""Mocked tests for Meridian's read-only Upstox Analytics Token & V3 history integration."""

import sys

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import api, upstox


@pytest.fixture
def upstox_client(monkeypatch):
    monkeypatch.delenv("UPSTOX_ANALYTICS_TOKEN", raising=False)
    monkeypatch.delenv("TERMINAL_API_TOKEN", raising=False)
    upstox.sessions.clear()
    calls = []
    routes = {}

    def fake_get(
        url,
        params=None,
        headers=None,
        timeout=None,
        follow_redirects=None,
        trust_env=None,
    ):
        calls.append((url, params, headers))
        for match, (code, body) in routes.items():
            if match in url:
                return httpx.Response(code, json=body)
        return httpx.Response(404, json={"status": "error"})

    monkeypatch.setattr(upstox.httpx, "get", fake_get)
    client = TestClient(api.app)
    yield client, calls, routes
    upstox.sessions.clear()
    client.close()


def _reliance_quote_payload():
    return {
        "status": "success",
        "data": {
            "NSE_EQ:RELIANCE": {
                "instrument_token": "NSE_EQ|INE002A01018",
                "symbol": "RELIANCE",
                "last_price": 1288.5,
                "net_change": 12.4,
                "volume": 5400000,
                "last_trade_time": "1766500000000",
                "ohlc": {
                    "open": 1278.0,
                    "high": 1295.0,
                    "low": 1272.0,
                    "close": 1276.1,
                },
            }
        },
    }


def test_unconfigured_status_and_quote_denied(upstox_client):
    client, calls, _ = upstox_client
    st = client.get("/upstox/status").json()
    assert st == {"envConfigured": False, "sessionActive": False, "readOnly": True}
    r = client.get("/upstox/quote?symbol=RELIANCE")
    assert r.status_code == 401
    assert not calls


def test_env_analytics_token_quote_and_indotech(upstox_client, monkeypatch):
    client, calls, routes = upstox_client
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "fixture-analytics-token-123456")
    routes["/v2/market-quote/quotes"] = (
        200,
        {
            "status": "success",
            "data": {
                "NSE_EQ:INDOTECH": {
                    "instrument_token": "NSE_EQ|INE332H01014",
                    "symbol": "INDOTECH",
                    "last_price": 2450.25,
                    "net_change": 34.0,
                    "volume": 125000,
                    "last_trade_time": "1766500000000",
                    "ohlc": {
                        "open": 2410.0,
                        "high": 2468.0,
                        "low": 2402.0,
                        "close": 2416.25,
                    },
                }
            },
        },
    )
    assert client.get("/upstox/status").json()["envConfigured"] is True
    r = client.get("/upstox/quote?symbol=INDOTECH")
    assert r.status_code == 200
    body = r.json()
    assert body["symbol"] == "INDOTECH"
    assert body["instrumentKey"] == "NSE_EQ|INE332H01014"
    assert body["price"] == 2450.25
    assert "fixture-analytics-token" not in r.text


def test_v3_historical_candles_sorted_oldest_first(upstox_client, monkeypatch):
    client, calls, routes = upstox_client
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "fixture-analytics-token-123456")
    routes["/v3/historical-candle/"] = (
        200,
        {
            "status": "success",
            "data": {
                "candles": [
                    [
                        "2026-12-23T00:00:00+05:30",
                        1280.0,
                        1295.0,
                        1275.0,
                        1288.5,
                        5400000,
                        0,
                    ],
                    [
                        "2026-12-22T00:00:00+05:30",
                        1268.0,
                        1282.0,
                        1260.0,
                        1276.1,
                        4800000,
                        0,
                    ],
                ]
            },
        },
    )
    r = client.get("/upstox/history?symbol=RELIANCE&unit=days&interval=1&months=6")
    assert r.status_code == 200
    body = r.json()
    assert body["source"] == "Upstox Historical V3"
    assert body["count"] == 2
    assert body["bars"][0]["time"].startswith("2026-12-22")
    assert body["bars"][1]["time"].startswith("2026-12-23")


def test_per_tab_connect_account_partial_403_and_disconnect(upstox_client):
    client, calls, routes = upstox_client
    routes["/v2/market-quote/quotes"] = (200, _reliance_quote_payload())
    routes["/v2/user/get-funds-and-margin"] = (403, {"status": "error"})
    routes["/v2/portfolio/long-term-holdings"] = (
        200,
        {
            "status": "success",
            "data": [
                {
                    "trading_symbol": "AMBUJACEM",
                    "exchange": "NSE",
                    "product": "D",
                    "quantity": 500,
                    "average_price": 317.1,
                    "last_price": 560.0,
                    "pnl": 121450.0,
                }
            ],
        },
    )
    routes["/v2/portfolio/short-term-positions"] = (
        200,
        {"status": "success", "data": []},
    )

    # Invalid/truncated token rejected cleanly without echoing secret
    bad = client.post("/upstox/connect", content="bad...token")
    assert bad.status_code == 400
    assert "bad...token" not in bad.text

    ok = client.post(
        "/upstox/connect", content="Bearer fixture-session-token-987654321"
    )
    assert ok.status_code == 200
    sid = ok.json()["session"]
    assert "fixture-session-token" not in ok.text

    acc = client.get("/upstox/account", headers={"X-Upstox-Session": sid})
    assert acc.status_code == 200
    acc_body = acc.json()
    assert len(acc_body["holdings"]) == 1
    assert "funds" in acc_body["errors"]

    client.post("/upstox/disconnect", headers={"X-Upstox-Session": sid})
    assert (
        client.get(
            "/upstox/quote?symbol=RELIANCE", headers={"X-Upstox-Session": sid}
        ).status_code
        == 401
    )


def test_hidden_prompt_launcher(monkeypatch, capsys):
    from backend import launch_upstox

    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "")
    monkeypatch.setattr(sys, "stdin", type("Tty", (), {"isatty": lambda self: True})())
    monkeypatch.setattr(
        launch_upstox, "getpass", lambda _label: "Bearer fixture-launch-token-123456"
    )

    def fake_run(*args, **kwargs):
        assert upstox.env_token() == "fixture-launch-token-123456"
        assert "Token loaded" in capsys.readouterr().out

    monkeypatch.setattr(launch_upstox.uvicorn, "run", fake_run)
    launch_upstox.main()


def test_upstox_live_engine_wires_snapshot_and_history(monkeypatch):
    from backend import upstox_live

    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "fixture-analytics-token-123456")
    engine = upstox_live.UpstoxLiveEngine()
    monkeypatch.setattr(upstox_live, "live", engine)

    assert len(upstox_live.UNIVERSE_KEYS) == 24
    assert upstox_live.UNIVERSE_KEYS["TMPV"] == "NSE_EQ|INE155A01022"

    # Mock batched quote + V3 candle endpoints
    batch_payload = {
        "status": "success",
        "data": {
            f"NSE_EQ:{sym}": {
                "instrument_token": key,
                "symbol": sym,
                "last_price": 1500.0 if sym == "RELIANCE" else 550.0,
                "net_change": 15.0 if sym == "RELIANCE" else 5.0,
                "volume": 2_000_000,
                "average_price": 1495.0 if sym == "RELIANCE" else 548.0,
                "last_trade_time": "1766500000000",
                "ohlc": {
                    "open": 1490.0,
                    "high": 1510.0,
                    "low": 1485.0,
                    "close": 1485.0,
                },
            }
            for sym, key in upstox_live.UNIVERSE_KEYS.items()
        },
    }
    candle_payload = {
        "status": "success",
        "data": {
            "candles": [
                [
                    f"2025-11-{day:02d}T00:00:00+05:30",
                    1480 + day,
                    1495 + day,
                    1475 + day,
                    1490 + day,
                    1_500_000,
                    0,
                ]
                for day in range(30, 0, -1)
            ]
        },
    }

    def fake_get(
        url,
        params=None,
        headers=None,
        timeout=None,
        follow_redirects=None,
        trust_env=None,
    ):
        if "/v2/market-quote/quotes" in url:
            return httpx.Response(200, json=batch_payload)
        if "/v3/historical-candle/" in url:
            return httpx.Response(200, json=candle_payload)
        return httpx.Response(404, json={})

    monkeypatch.setattr(upstox.httpx, "get", fake_get)
    engine.refresh_quotes(force=True)
    # Seed daily bars for RELIANCE indicators
    engine.get_bars("RELIANCE", unit="days", interval=1, days=60)
    engine.refresh_quotes(force=True)

    with TestClient(api.app) as client:
        snap = client.get("/snapshot").json()
        assert "Upstox" in snap["source"]
        assert len(snap["quotes"]) == 24
        rel = next(q for q in snap["quotes"] if q["symbol"] == "RELIANCE")
        assert rel["price"] == 1500.0
        assert rel["rsi"] is not None
        assert rel["macd"] != 0.0

        hist = client.get("/history/RELIANCE?minutes=5").json()
        assert "Upstox V3" in hist["source"]
        assert len(hist["bars"]) == 30

        ls = client.get("/upstox/live-status").json()
        assert ls["active"] is True
        assert ls["quotes_cached"] == 24


def test_free_gemini_and_groq_ai_provider_routing(monkeypatch):
    from pydantic import BaseModel
    from backend import providers

    class Sample(BaseModel):
        supporting: str
        opposing: str
        uncertainty: str

    for k in ("GEMINI_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(k, raising=False)
    assert providers.ai_provider() is None
    assert providers.ai_configured() is False

    seen = []

    def fake_post(url, headers=None, timeout=None, json=None):
        seen.append((url, json["model"]))
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"supporting":"Trend up","opposing":"High RSI","uncertainty":"Small sample"}'
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(providers.httpx, "post", fake_post)

    # Gemini free tier takes priority when set
    monkeypatch.setenv("GEMINI_API_KEY", "fixture-gemini-key")
    monkeypatch.setenv("GROQ_API_KEY", "fixture-groq-key")
    assert providers.ai_provider() == "gemini"
    assert providers.ai_configured() is True
    out = providers.ai.extract("Explain", {"symbol": "RELIANCE"}, Sample)
    assert out.supporting == "Trend up"
    assert "generativelanguage.googleapis.com" in seen[-1][0]

    # Groq free tier used when Gemini unset
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert providers.ai_provider() == "groq"
    assert providers.ai_configured() is True
    out2 = providers.ai.extract("Explain", {"symbol": "RELIANCE"}, Sample)
    assert out2.uncertainty == "Small sample"
    assert "api.groq.com" in seen[-1][0]


def test_copilot_uses_gemini_with_grounded_context(monkeypatch):
    from backend import api, providers

    monkeypatch.setenv("GEMINI_API_KEY", "fixture-gemini-key")
    captured = {}

    def fake_extract(instructions, data, schema):
        captured["data"] = data
        return schema(
            answer="RELIANCE is shown with live/replay context; this is read-only research, not advice.",
            tool="setup",
        )

    monkeypatch.setattr(providers.ai, "extract", fake_extract)
    api.store.migrate()
    client = TestClient(api.app)
    res = client.post(
        "/copilot",
        json={
            "question": "Which stock has the strongest setup right now?",
            "symbol": "RELIANCE",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["tool"] == "setup"
    assert "Gemini AI" in body["source"]
    assert len(captured["data"]["DATA"]["watchlist_quotes"]) == 24
    assert "paper_portfolio" in captured["data"]["DATA"]
