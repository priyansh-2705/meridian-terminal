import hashlib
import time
from datetime import datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import api, groww


@pytest.fixture
def broker(monkeypatch):
    for name in (
        "GROWW_API_KEY",
        "GROWW_API_SECRET",
        "GROWW_ACCESS_TOKEN",
        "TERMINAL_API_TOKEN",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(groww, "quotes", groww.GrowwQuotes())
    client = TestClient(api.app)
    calls = []
    responses = []

    def handle(request):
        calls.append(request)
        assert request.url.host == "api.groww.in"
        code, body = responses.pop(0)
        return httpx.Response(code, json=body)

    real_client = httpx.Client
    monkeypatch.setattr(
        groww.httpx,
        "Client",
        lambda **kw: real_client(transport=httpx.MockTransport(handle), **kw),
    )
    yield client, calls, responses
    client.close()


PATH = "/connections/groww/RELIANCE"


def test_signin_errors_are_separate_from_quote_errors(broker, monkeypatch):
    client, calls, responses = broker
    monkeypatch.setenv("GROWW_API_KEY", "fixture-key")
    monkeypatch.setenv("GROWW_API_SECRET", "fixture-secret")
    responses.append((403, {"error": {"code": "GA005", "message": "fixture-secret"}}))
    result = client.get(PATH)
    assert result.status_code == 403
    assert "sign-in failed (HTTP 403, GA005)" in result.json()["detail"]
    assert "fixture-secret" not in result.text
    assert [r.url.path for r in calls] == ["/v1/token/api/access"]


def test_live_data_denial_after_token_issued(broker, monkeypatch):
    client, calls, responses = broker
    monkeypatch.setenv("GROWW_API_KEY", "fixture-key")
    monkeypatch.setenv("GROWW_API_SECRET", "fixture-secret")
    expiry = (datetime.now(groww.IST) + timedelta(hours=1)).isoformat()
    responses.extend(
        [
            (200, {"token": "fixture-token", "expiry": expiry}),
            (403, {"error": {"code": "fixture-key", "message": "fixture-token"}}),
        ]
    )
    result = client.get(PATH)
    assert "Groww quote failed (HTTP 403)" in result.json()["detail"]
    assert "issued a session token" in result.text
    assert "Live Data API" in result.text and "fixture-" not in result.text
    assert len(calls) == 2


def test_direct_token_rejection_and_clock_skew(broker, monkeypatch):
    client, calls, responses = broker
    monkeypatch.setenv("GROWW_ACCESS_TOKEN", "fixture-token")
    responses.append((401, {}))
    assert "fresh Groww access token" in client.get(PATH).text
    assert [r.url.path for r in calls] == ["/v1/live-data/quote"]
    expired = httpx.Response(400, headers={"Date": "Tue, 18 Feb 2020 10:00:00 GMT"})
    with pytest.raises(groww.HTTPException) as error:
        groww.read_response(expired, auth=True)
    assert "computer clock" in error.value.detail


@pytest.mark.parametrize("mode", ["pair", "token"])
def test_private_prompts_before_startup(monkeypatch, capsys, mode):
    from backend import launch_groww
    import sys

    for name in ("GROWW_API_KEY", "GROWW_API_SECRET", "GROWW_ACCESS_TOKEN"):
        monkeypatch.setenv(name, "")
    monkeypatch.setattr(sys, "argv", ["app"] + (["--token"] if mode == "token" else []))
    monkeypatch.setattr(sys.stdin, "isatty", lambda: True)
    inputs = iter(
        ["fixture-token"] if mode == "token" else ["fixture-key", "fixture-secret"]
    )
    prompts = []

    def hidden_input(label):
        assert not capsys.readouterr().out
        prompts.append(label)
        return next(inputs)

    monkeypatch.setattr(launch_groww, "getpass", hidden_input)

    def run(*args, **kwargs):
        assert groww.configured()
        assert len(prompts) == (1 if mode == "token" else 2)
        assert bool(groww.os.getenv("GROWW_ACCESS_TOKEN")) == (mode == "token")
        assert capsys.readouterr().out == "Credentials entered. Starting Meridian...\n"

    monkeypatch.setattr(launch_groww.uvicorn, "run", run)
    launch_groww.main()


def test_unconfigured_and_read_only(broker):
    client, calls, _ = broker
    assert client.get(PATH).status_code == 503
    assert client.get("/connections/groww/NOTLISTED").status_code == 404
    assert client.post(PATH, json={"side": "buy"}).status_code == 405
    assert not calls


def test_groww_approval_flow_and_cache(broker, monkeypatch):
    import json

    client, calls, responses = broker
    monkeypatch.setenv("GROWW_API_KEY", "fixture-key")
    monkeypatch.setenv("GROWW_API_SECRET", "fixture-secret")
    expiry = (datetime.now(groww.IST) + timedelta(hours=1)).isoformat()
    responses.append((200, dict(token="fixture-token", isActive=True, expiry=expiry)))
    for age, freshness in [(5, "Fresh"), (65, "Stale")]:
        groww.quotes._next_quote = 0
        ts = int((time.time() - age) * 1000)
        responses.append(
            (
                200,
                dict(
                    status="SUCCESS",
                    payload=dict(
                        last_price=123.45,
                        day_change_perc=-0.3,
                        volume=400,
                        last_trade_time=ts,
                    ),
                ),
            )
        )
        result = client.get(PATH)
        assert result.status_code == 200
        assert "fixture" not in result.text
        assert result.json()["freshness"] == freshness
        assert result.json()["lastTradeMs"] == ts
        assert result.json()["price"] == 123.45
    assert [r.url.path for r in calls] == [
        "/v1/token/api/access",
        "/v1/live-data/quote",
        "/v1/live-data/quote",
    ]
    assert calls[0].headers["authorization"] == "Bearer fixture-key"
    payload = json.loads(calls[0].content)
    assert payload["key_type"] == "approval"
    assert (
        payload["checksum"]
        == hashlib.sha256(
            ("fixture-secret" + payload["timestamp"]).encode()
        ).hexdigest()
    )
    assert calls[1].headers["authorization"] == "Bearer fixture-token"
    assert dict(calls[1].url.params) == dict(
        exchange="NSE", segment="CASH", trading_symbol="RELIANCE"
    )
    assert client.get(PATH).status_code == 429


@pytest.mark.parametrize(
    "status,expected", [(401, 403), (403, 403), (429, 429), (500, 502), (200, 502)]
)
def test_groww_provider_errors_are_redacted(broker, monkeypatch, status, expected):
    client, _, responses = broker
    monkeypatch.setenv("GROWW_ACCESS_TOKEN", "fixture-token")
    responses.append((status, {"status": "FAILURE", "message": "sensitive response"}))
    result = client.get(PATH)
    assert result.status_code == expected
    assert (
        "sensitive response" not in result.text and "fixture-token" not in result.text
    )


@pytest.mark.parametrize(
    "payload,expected",
    [
        ({"last_price": 0}, 502),
        ({"last_price": -45}, 502),
        ({"last_price": True}, 502),
        ({"last_price": 125}, 200),
        ({"last_price": 125, "last_trade_time": 0}, 200),
    ],
)
def test_groww_partial_payload(broker, monkeypatch, payload, expected):
    client, _, responses = broker
    monkeypatch.setenv("GROWW_ACCESS_TOKEN", "fixture-token")
    responses.append((200, dict(status="SUCCESS", payload=payload)))
    result = client.get(PATH)
    assert result.status_code == expected
    if expected == 200:
        assert (
            result.json()["freshness"] == "Unknown"
            and result.json()["lastTradeMs"] is None
        )
