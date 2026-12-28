from datetime import datetime, timedelta
import json
import pytest

from backend import paper_forward as pf, swing_plans as sp
from backend.market import IST


@pytest.fixture
def isolated_pf(tmp_path, monkeypatch):
    monkeypatch.setattr(pf, "STATE_PATH", tmp_path / "paper_forward.json")
    monkeypatch.setattr(sp, "CACHE_ROOT", tmp_path / "daily_candles")
    monkeypatch.setattr(pf.ql, "INDEX_ROOT", tmp_path / "index_candles")
    return tmp_path


def _write_nifty(root, day, bull=True):
    d = root / "index_candles" / day
    d.mkdir(parents=True, exist_ok=True)
    base = datetime(2026, 10, 1).date()
    bars = []
    for i in range(70):
        px = 24000.0 + i * (15.0 if bull else -15.0)
        bars.append(
            dict(
                time=f"{(base + timedelta(days=i)).isoformat()}T00:00:00+05:30",
                open=px,
                high=px + 50,
                low=px - 50,
                close=px,
                volume=0,
            )
        )
    (d / "NIFTY50.json").write_text(json.dumps(bars), encoding="utf-8")


def _write_stock(root, day, sym):
    d = root / "daily_candles" / day
    d.mkdir(parents=True, exist_ok=True)
    base = datetime(2026, 9, 1).date()
    bars = []
    px = 200.0
    for i in range(100):
        px = round(px + (1.4 if i % 3 != 0 else -1.6), 2)
        bars.append(
            dict(
                time=f"{(base + timedelta(days=i)).isoformat()}T00:00:00+05:30",
                open=round(px - 0.2, 2),
                high=round(px + 2.0, 2),
                low=round(px - 2.0, 2),
                close=px,
                volume=500_000,
            )
        )
    (d / f"{sym}.json").write_text(json.dumps(bars), encoding="utf-8")
    return px


def test_stays_in_cash_when_nifty_below_ema50(isolated_pf):
    now = datetime(2026, 12, 28, 10, 0, tzinfo=IST)  # Monday live hours
    _write_nifty(isolated_pf, "2026-12-28", bull=False)
    px = _write_stock(isolated_pf, "2026-12-28", "ALPHA")
    st = pf.evaluate_step(now=now, quote_map={"ALPHA": {"symbol": "ALPHA", "series": "EQ", "price": px, "low": px - 1, "high": px + 1}})
    assert st["openPositions"] == []
    assert st["cash"] == pf.DEFAULT_CAPITAL
    assert st["lastEntryDay"] == "2026-12-28"


def test_enters_once_per_day_and_exits_on_stop(isolated_pf):
    now = datetime(2026, 12, 28, 10, 0, tzinfo=IST)
    _write_nifty(isolated_pf, "2026-12-28", bull=True)
    px = _write_stock(isolated_pf, "2026-12-28", "BETA")
    q_map = {"BETA": {"symbol": "BETA", "series": "EQ", "price": px, "low": px - 0.5, "high": px + 0.5}}
    st1 = pf.evaluate_step(now=now, quote_map=q_map)
    assert len(st1["openPositions"]) == 1
    assert st1["cash"] < pf.DEFAULT_CAPITAL
    assert st1["totalFees"] > 0

    # Running again same day must NOT duplicate the entry
    st2 = pf.evaluate_step(now=now + timedelta(minutes=5), quote_map=q_map)
    assert len(st2["openPositions"]) == 1

    # Hit stop-loss
    stop = st1["openPositions"][0]["stop"]
    st3 = pf.evaluate_step(
        now=now + timedelta(hours=1),
        quote_map={"BETA": {"symbol": "BETA", "series": "EQ", "price": stop - 0.5, "low": stop - 1.0, "high": stop + 0.2}},
    )
    assert st3["openPositions"] == []
    assert len(st3["closedTrades"]) == 1
    assert st3["closedTrades"][0]["reason"] == "Stop"
    assert st3["closedTrades"][0]["pnl"] < 0
