from datetime import date, timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend import api, nse, swing


def bars(n=70, step=1):
    start = date(2025, 1, 1)
    result = []
    for i in range(n):
        x = 200 + i * step
        result.append(
            {
                "time": (start + timedelta(days=i)).isoformat(),
                "open": x,
                "close": x,
                "high": x + 0.5,
                "low": x - 0.5,
                "volume": 20000,
                "vwap": x,
            }
        )
    return result


def config(**kwargs):
    return swing.Simulation(symbol="ABC", asof="2025-03-11", **kwargs)


@pytest.mark.parametrize(
    ("step", "trend", "pattern", "rsi"),
    [
        (1, "Bullish", "Breakout", 100),
        (-1, "Bearish", "Breakdown", 0),
        (0, "Mixed", "In range", 50),
    ],
)
def test_indicators_use_prior_range_and_volume(step, trend, pattern, rsi):
    data = bars(step=step)
    data[-1]["volume"] = 40000
    value = swing.evaluate(data)
    assert value["relative"] == 2
    assert value["rsi"] == rsi
    assert value["pattern"] == pattern and value["trend"] == trend
    assert value["score"] == sum(f["points"] for f in value["facts"])
    assert value["support"] == min(b["low"] for b in data[-21:-1])
    assert value["resistance"] == max(b["high"] for b in data[-21:-1])
    assert value["atr"] == pytest.approx(1.5 if step else 1)


def test_neutral_volumes_and_rolling_warmup():
    data = bars()
    data[-2]["volume"] = None
    assert swing.evaluate(data)["relative"] is None
    assert swing.evaluate(data) == swing.evaluate(data[-50:])
    assert swing.ema([2, 4, 7], 2) == pytest.approx([10 / 3, 52 / 9])


def test_next_open_and_stop_before_target():
    data = bars()
    data[50].update(open=255, high=275, low=233)
    result = swing.simulate(data, config(fees=0, slip=0))
    trade = result["trades"][0]
    assert (
        trade["signalDate"] == data[49]["time"] and trade["opened"] == data[50]["time"]
    )
    assert trade["entry"] == 255 and trade["reason"] == "Stop" and trade["exit"] == 252
    assert trade["qty"] == 98 and trade["pnl"] == -294
    assert result["drawdown"] >= 0.29
    data[60]["close"] = 400
    assert swing.simulate(data, config(fees=0, slip=0))["trades"][0] == trade


def test_gap_costs_and_terminal_liquidation():
    data = bars()
    data[51].update(open=220, low=219)
    result = swing.simulate(data, config())
    trade = result["trades"][0]
    assert (
        trade["reason"] == "Gap stop" and trade["exit"] < 220 and trade["entry"] > 250
    )
    assert result["costs"] > 0
    assert result["curve"][-1] == pytest.approx(
        100000 + sum(t["pnl"] for t in result["trades"]), abs=0.05
    )
    assert result["net"] < swing.simulate(data, config(fees=0, slip=0))["net"]


def test_no_signals_leave_cash_and_warn():
    result = swing.simulate(bars(step=0), config())
    assert result["net"] == 0 and not result["trades"] and result["warnings"]


@pytest.fixture
def example(monkeypatch):
    data = bars()
    sample = {
        "asof": data[-1]["time"],
        "bars": data,
        "actions": [],
        "actionError": None,
        "warning": None,
    }
    monkeypatch.setattr(swing, "session", lambda: sample["asof"])
    monkeypatch.setattr(nse, "history", lambda sym, m: sample)
    monkeypatch.delenv("TERMINAL_API_TOKEN", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    return TestClient(api.app), sample


def test_stale_and_unadjusted_exclusions(example):
    client, sample = example
    path = "/nse/analysis?symbol=ABC"
    assert client.get(path + "&asof=2025-01-02").status_code == 409
    assert client.get(path).json()["ai"] is False
    sample["actions"] = [{"date": sample["asof"], "purpose": "Stock Split 2:1"}]
    assert client.get(path).status_code == 422
    sample["actionError"] = "offline"
    assert client.get(path).status_code == 503
    assert client.get("/nse/analysis?symbol=BAD/URL").status_code == 422
    assert (
        client.post(
            "/nse/backtest", json={"symbol": "ABC", "asof": sample["asof"], "risk": 100}
        ).status_code
        == 422
    )


def test_interpret_uses_derived_data_only(example, monkeypatch):
    client, sample = example
    payload = {"symbol": "ABC", "asof": sample["asof"]}
    assert client.post("/nse/interpret", json=payload).status_code == 503
    monkeypatch.setenv("OPENAI_API_KEY", "test-only")

    def extract(instructions, data, schema):
        assert (
            data["symbol"] == "ABC" and "closes" not in data and "portfolio" not in data
        )
        assert "test-only" not in str(data)
        return schema(
            supporting="Rising close",
            opposing="Limited",
            uncertainty="Unadjusted prices",
        )

    monkeypatch.setattr(swing.providers.ai, "extract", extract)
    assert (
        client.post("/nse/interpret", json=payload).json()["supporting"]
        == "Rising close"
    )


def test_turnover_date_must_match(example, monkeypatch):
    client, sample = example
    turnover = {
        "date": sample["asof"],
        "stocks": [{"symbol": s} for s in ["ABC", "M&M", "ABC", "BAD/URL"]],
    }
    monkeypatch.setattr(nse.nse, "call", lambda *args, **kwargs: turnover)
    assert client.get("/nse/universe").json()["symbols"] == ["ABC", "M&M"]
    turnover["date"] = "2024-12-31"
    assert client.get("/nse/universe").status_code == 503


def test_vwap_and_separate_settlement_series(monkeypatch):
    row = {
        "symbol": "ABC",
        "date": "2026-04-22",
        "open": 90,
        "close": 105,
        "low": 85,
        "high": 110,
        "volume": 10,
        "totalTradedValue": 1000,
    }
    raw = {
        "symbol": "ABC",
        "data": [
            row,
            dict(row, series="T0", low=999),
            dict(row, series="T0", date="2026-04-23"),
        ],
    }
    monkeypatch.setattr(nse.nse, "call", lambda *args, **kwargs: raw)
    data, stamp = nse.daily_bars("ABC", 3)
    assert data[0]["vwap"] == 100 and stamp["missingRegular"] == ["2026-04-23"]
    row["totalTradedValue"] = 1
    assert nse.daily_bars("ABC", 3)[0][0]["vwap"] is None


def test_no_score_without_adequate_history():
    with pytest.raises(HTTPException):
        swing.evaluate(bars(49))
