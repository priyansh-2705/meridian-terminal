from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from backend import api, market, providers, research, store


@pytest.fixture
def client(tmp_path, monkeypatch):
    engine = create_engine("sqlite:///" + (tmp_path / "ledger.db").as_posix())
    monkeypatch.setattr(store, "engine", engine)
    monkeypatch.delenv("TERMINAL_API_TOKEN", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    api.requests.clear()
    with TestClient(api.app) as client:
        yield client
    engine.dispose()


def order(s, **overrides):
    return dict(
        dict(
            id=str(uuid4()),
            symbol="RELIANCE",
            quantity=5,
            side="Buy",
            kind="Market",
            stop=round(market.quote("RELIANCE", s["cursor"])["price"] * 0.98, 2),
            trigger=0,
            cursor=s["cursor"],
        ),
        **overrides,
    )


def test_replay_metadata_and_no_future(client):
    s = client.get("/snapshot").json()
    assert len(s["quotes"]) == 24 and all(
        q["freshness"] == "Replay" for q in s["quotes"]
    )
    h = client.get("/history/NIFTY?minutes=1&cursor=1200").json()
    assert len(h["bars"]) == s["cursor"] + 1
    assert h["bars"][-1]["time"] + 60 == s["asof"]
    assert all(
        b["low"]
        <= min(b["open"], b["close"])
        <= max(b["open"], b["close"])
        <= b["high"]
        for b in h["bars"]
    )
    assert client.get("/history/invalid").status_code == 404


def test_indicators_and_aggregate():
    bars = [
        dict(
            open=100 + i,
            high=101 + i,
            low=99 + i,
            close=100 + i,
            volume=10,
            time=i * 60,
        )
        for i in range(30)
    ]
    m = market.metrics(bars)
    assert (
        m["rsi"] == 100 and m["atr"] == 2 and m["vwap"] == 114.5 and m["sma"] == 119.5
    )
    assert m["rvol"] == 1 and m["macd"] > 0
    a = market.aggregate(bars[:7], 5)
    assert a[0] == dict(open=100, high=105, low=99, close=104, volume=50, time=0)
    assert a[1]["volume"] == 20


def test_paper_roundtrip_idempotence(client):
    s = client.get("/snapshot").json()
    o = order(s)
    assert client.post("/orders", json=o).json()["status"] == "Pending"
    assert client.post("/orders", json=o).json()["status"] == "Pending"
    assert client.post("/orders", json={**o, "quantity": 6}).status_code == 422
    assert client.post("/orders", json={**o, "id": str(uuid4())}).status_code == 422
    client.post("/advance", json={"cursor": s["cursor"]})
    s = client.get("/snapshot").json()
    assert len(s["orders"]) == 1 and s["orders"][0]["status"] == "Filled"
    p = s["portfolio"]
    assert p["positions"][0]["quantity"] == 5
    assert p["equity"] == pytest.approx(p["cash"] + p["exposure"])
    assert p["cash"] == pytest.approx(p["capital"] - p["invested"])
    client.post("/orders", json=order(s, side="Sell", stop=0))
    client.post("/advance", json={"cursor": s["cursor"]})
    p = client.get("/snapshot").json()["portfolio"]
    assert p["positions"] == [] and p["realized"] == pytest.approx(
        p["cash"] - p["capital"]
    )


def test_risk_rejections_and_switch(client):
    s = client.get("/snapshot").json()
    assert (
        client.post("/orders", json=order(s, quantity=100000)).json()["status"]
        == "Rejected"
    )
    assert (
        client.post("/orders", json=order(s, side="Sell")).json()["status"]
        == "Rejected"
    )
    assert (
        client.post("/orders", json=order(s, cursor=s["cursor"] - 1)).status_code == 422
    )
    client.post("/orders", json=order(s))
    client.post("/risk", json={**s["risk"], "kill": True})
    assert client.get("/snapshot").json()["orders"][-1]["status"] == "Cancelled"
    assert (
        client.post("/orders", json=order(s)).json()["reason"]
        == "Emergency stop is active"
    )
    with store.engine.connect() as conn:
        assert conn.execute(text("select count(*) from audit_event")).scalar() >= 4


def test_concurrent_retry(client):
    s = client.get("/snapshot").json()
    o = order(s)
    with ThreadPoolExecutor(4) as pool:
        results = list(
            pool.map(lambda _: client.post("/orders", json=o).status_code, range(4))
        )
    assert results == [200] * 4 and len(store.read()["orders"]) == 1


def test_alerts_and_limits(client):
    s = client.get("/snapshot").json()
    alert = dict(symbol="RELIANCE", field="price", direction="Above", value=1)
    assert client.post("/alerts", json=alert).status_code == 200
    assert client.post("/alerts", json=alert).status_code == 422
    price = market.quote("RELIANCE", s["cursor"])["price"]
    o = order(
        s, kind="Limit", trigger=round(price * 0.98, 2), stop=round(price * 0.97, 2)
    )
    client.post("/orders", json=o)
    client.post("/advance", json={"cursor": s["cursor"]})
    s = client.get("/snapshot").json()
    assert s["alerts"][0]["fired"] and s["orders"][0]["status"] == "Pending"
    assert client.post("/orders/" + o["id"] + "/cancel").json()["status"] == "Cancelled"


def test_backtest_costs_and_stop_priority():
    bars = [
        dict(open=100, high=100.1, low=99.9, close=100, volume=5000, time=60 * i)
        for i in range(30)
    ]
    bars[19].update(close=101, high=101)
    bars[20].update(low=95, high=106)
    cfg = api.Backtest(
        symbol="RELIANCE",
        strategy="Custom rules",
        rules=["Above VWAP"],
        stop=2,
        target=2,
        fees=5,
        slippage=2,
    )
    r = research.run(bars, cfg)
    t = r["trades"][0]
    assert t["opened"] == bars[20]["time"] and t["reason"] == "Stop"
    assert t["entry"] == pytest.approx(100 * 1.0002) and t["pnl"] < 0
    assert r["ending"] == pytest.approx(
        cfg.capital + sum(t["pnl"] for t in r["trades"])
    )
    assert r["drawdown"] > 0


def test_news_dedup_and_copilot(client):
    e = dict(
        title="Example document issued for testing",
        body="Test content only.",
        source="Test fixture",
        url="https://example.org/test",
        symbol=None,
        published="2025-02-18T08:00:00+05:30",
    )
    items = []
    assert (
        providers.merge_news(
            items,
            [e, {**e, "url": "https://example.org/another", "title": e["title"] + "."}],
        )
        == 1
    )
    r = client.post("/copilot", json={"question": "What is my portfolio risk?"}).json()
    assert r["tool"] == "risk" and "Paper equity" in r["answer"]
    assert (
        client.post("/copilot", json={"question": "execute a trade"}).json()["tool"]
        == "unknown"
    )
    assert not client.get("/snapshot").json()["orders"]


def test_auth_origin_and_invalid_data(client, monkeypatch):
    assert (
        client.post(
            "/watchlist",
            json={"symbols": ["RELIANCE"]},
            headers={"origin": "https://external.example"},
        ).status_code
        == 403
    )
    assert client.post("/watchlist", json={"symbols": ["MADEUP"]}).status_code == 404
    monkeypatch.setenv("TERMINAL_API_TOKEN", "unit-test")
    assert client.get("/snapshot").status_code == 401
    assert (
        client.get("/snapshot", headers={"X-Terminal-Token": "unit-test"}).status_code
        == 200
    )


def test_acknowledged_historical_import_and_ai_evidence(client, monkeypatch):
    assert client.post("/news/historical").json()["added"] == 1
    assert client.post("/news/historical").json()["added"] == 0
    row = store.read()["articles"][0]
    fields = dict(
        category="Economic release",
        sentiment="Neutral",
        duration="Unknown",
        reasoning="Economy-wide statistic.",
        materiality="Unknown",
        uncertainty="Instrument effect unknown",
        evidence=row["body"][:23],
    )
    monkeypatch.setattr(
        providers.ai, "extract", lambda *args: providers.Classification(**fields)
    )
    assert client.post("/news/0/analyze").status_code == 200
    fields["evidence"] = "This text is absent from the source."
    assert client.post("/news/0/analyze").status_code == 422
    assert store.read()["articles"][0]["analysis"]["evidence"] == row["body"][:23]


def test_manual_holdings_reset_and_risk_capacity(client):
    r = client.post(
        "/holdings", json={"symbol": "AMBUJACEM", "quantity": 500, "average": 317.10}
    )
    assert r.status_code == 200
    s = client.get("/snapshot").json()
    h = s["portfolio"]["positions"][0]
    assert h["average"] == 317.10 and h["value"] == pytest.approx(500 * h["price"])
    assert s["portfolio"]["capital"] == 1158550
    assert (
        client.post("/reset", json={"capital": 100000, "confirm": "NO"}).status_code
        == 422
    )
    assert (
        client.post("/reset", json={"capital": 100000, "confirm": "RESET"}).status_code
        == 200
    )
    assert client.get("/snapshot").json()["portfolio"]["positions"] == []


def test_read_only_broker_missing_credentials(client, monkeypatch):
    monkeypatch.delenv("KITE_ACCESS_TOKEN", raising=False)
    assert client.get("/connections/kite/RELIANCE").status_code == 422
    assert (
        client.post("/connections/kite/RELIANCE", json={"side": "buy"}).status_code
        == 405
    )
