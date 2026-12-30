from datetime import datetime, timedelta
import pytest
from fastapi.testclient import TestClient

from backend import api, swing_plans as sp
from backend.market import IST

NOW = datetime(2026, 12, 28, 10, 0, tzinfo=IST)


def make_bars(n=120, start_price=100.0, step=0.4, spread=2.0, volume=1_000_000):
    base = datetime(2026, 7, 1).date()
    bars = []
    for i in range(n):
        d = (base + timedelta(days=i)).isoformat()
        c = round(start_price + i * step, 2)
        bars.append(
            dict(
                time=f"{d}T00:00:00+05:30",
                open=round(c - 0.2, 2),
                high=round(c + spread, 2),
                low=round(c - spread, 2),
                close=c,
                volume=volume,
            )
        )
    return bars


@pytest.fixture(autouse=True)
def isolate_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(sp, "CACHE_ROOT", tmp_path / "daily_candles")


def test_brackets_and_cnc_charges():
    c_short = sp.SwingBudget(bracket="short", capital=210000)
    c_long = sp.SwingBudget(bracket="long", capital=210000)
    assert sp.bracket_params(c_short)[3] < sp.bracket_params(c_long)[3]
    with pytest.raises(ValueError):
        sp.SwingBudget(bracket="custom", minDays=20, maxDays=5)

    est = sp.estimate_cnc_charges(entry=1000, exit_price=1100, qty=50)
    # Buy ₹50k + Sell ₹55k = ₹1.05L turnover → STT ₹105 + DP ₹23.60 + stamp ₹7.50 + txn/sebi/gst + brok ₹40+gst
    assert est["dp"] == 23.60
    assert est["statutory"] > 135
    assert est["withBrokerage"] > est["statutory"]
    assert est["breakevenBps"] > 30


def test_horizon_scales_stop_and_target_on_real_bars():
    bars = make_bars(n=220, start_price=200.0, step=0.5, spread=3.0)
    metrics = sp.compute_swing_metrics(
        bars, live_price=312.0, live_vol=1_500_000, live_high=315.0, live_low=308.0, today_str="2027-03-01"
    )
    assert metrics is not None and metrics["ema200"] is not None
    assert metrics["rvol20"] == pytest.approx(1.5, abs=0.05)

    p_short = sp.score_swing_candidate(
        312.0, metrics, sp.SwingBudget(bracket="short", capital=210000), 1.2, 5, 1, "Risk-on"
    )[4]
    p_long = sp.score_swing_candidate(
        312.0, metrics, sp.SwingBudget(bracket="long", capital=210000), 4.5, 5, 1, "Risk-on"
    )[4]
    assert p_short and p_long
    assert (p_short["entry"] - p_short["stop"]) < (p_long["entry"] - p_long["stop"])
    assert p_short["target"] - p_short["entry"] == pytest.approx(
        2 * (p_short["entry"] - p_short["stop"]), abs=0.15
    )


def test_full_universe_stage1_and_cached_v3_enrichment():
    base = NOW.date() - timedelta(days=101)
    bars = []
    for i in range(100):
        d = (base + timedelta(days=i)).isoformat()
        c = round(100.0 + i * 0.3, 2)
        bars.append(dict(time=f"{d}T00:00:00+05:30", open=c - 0.2, high=c + 2.0, low=c - 2.0, close=c, volume=1_000_000))
    day_key = NOW.date().isoformat()
    # A genuine breakout with enough historical room for the configured stop.
    for i,b in enumerate(bars):
        c = 91 + i*.37 + (1 if i%3 else -1)
        b.update(open=c-.1,close=c,high=c+.25,low=c-.25)
    sp._write_cached_bars("VERIFIED", day_key, bars)
    stale_bars = make_bars(n=100, start_price=100.0, step=0.3, spread=2.0)  # ends Oct 2026
    sp._write_cached_bars("STALEHIST", day_key, stale_bars)
    rows = [
        dict(
            symbol="VERIFIED",
            series="EQ",
            price=131.0,
            pct=2.0,
            volume=1_200_000,
            average=130.0,
            open=129.0,
            high=132.0,
            low=128.5,
            trade=int(NOW.timestamp()),
            tickPaise=5,
            lot=1,
        ),
        dict(
            symbol="STALEHIST",
            series="EQ",
            price=131.0,
            pct=2.0,
            volume=1_200_000,
            average=130.0,
            open=129.0,
            high=132.0,
            low=128.5,
            trade=int(NOW.timestamp()),
            tickPaise=5,
            lot=1,
        ),
        dict(
            symbol="QUEUED",
            series="EQ",
            price=250.0,
            pct=1.5,
            volume=500_000,
            average=249.0,
            open=247.0,
            high=252.0,
            low=246.0,
            trade=int(NOW.timestamp()),
            tickPaise=5,
            lot=1,
        ),
        dict(
            symbol="THIN",
            series="EQ",
            price=50.0,
            pct=1.0,
            volume=1000,
            average=50.0,
            open=49.5,
            high=50.5,
            low=49.0,
            trade=int(NOW.timestamp()),
            tickPaise=5,
            lot=1,
        ),
    ]
    snap = dict(rows=rows, total=4, busy=False, completed=int(NOW.timestamp()))
    rep = sp.build_swing_report(snap, sp.SwingBudget(bracket="swing", capital=210000), NOW)
    assert rep["checked"] == 4 and rep["eligible"] == 3 and rep["verified"] == 1
    by_sym = {r["symbol"]: r for r in rep["rows"]}
    assert by_sym["VERIFIED"]["verified"] is True and by_sym["VERIFIED"]["plan"] is not None
    assert by_sym["STALEHIST"]["verified"] is False and "Stale" in by_sym["STALEHIST"]["reason"]
    assert by_sym["QUEUED"]["verified"] is False and by_sym["QUEUED"]["conviction"] == "Pending"
    assert by_sym["THIN"]["reason"] is not None


@pytest.fixture
def fixed_exit(monkeypatch):
    # Exercise accounting and exit precedence independently of target eligibility.
    monkeypatch.setattr(sp,"swing_exit",lambda bars,entry,distance,*args: entry+2*distance)


def test_swing_backtest_respects_max_days_and_fees(fixed_exit):
    base = datetime(2026, 7, 1).date()
    bars = []
    price = 100.0
    for i in range(120):
        # Gentle upward drift with realistic pullbacks so RSI stays inside 48-68
        delta = 1.1 if i % 3 != 0 else -1.4
        price = round(price + delta, 2)
        d = (base + timedelta(days=i)).isoformat()
        bars.append(
            dict(
                time=f"{d}T00:00:00+05:30",
                open=round(price - 0.2, 2),
                high=round(price + 1.2, 2),
                low=round(price - 1.2, 2),
                close=price,
                volume=1_000_000,
            )
        )
    cfg = sp.SwingBudget(bracket="custom", minDays=3, maxDays=5, capital=210000, risk=1.0, allocation=20)
    res = sp.run_swing_backtest(bars, cfg, stop_mult=1.5)
    assert res["tradesCount"] > 0
    assert all(t["days"] <= 5 for t in res["trades"])
    assert res["totalFees"] > 0
    if res["tradesCount"] < 10:
        assert res["winRate"] is None


def test_swing_api_forbids_execute_flag(monkeypatch):
    monkeypatch.setattr(sp.market_check.board, "read", lambda: dict(rows=[], total=0, busy=False, completed=0))
    client = TestClient(api.app)
    assert client.post("/upstox/swing-plans", json={"execute": True}).status_code == 422
    assert client.post("/upstox/swing-plans", json={"bracket": "custom", "minDays": 10, "maxDays": 20}).status_code == 200


def test_rvol_excludes_latest_session_and_warning_cap_prevents_100():
    bars = make_bars(n=250, start_price=100.0, step=0.5, spread=2.0, volume=1_000_000)
    # Latest completed bar has 4x volume spike and sits just under 52w high
    bars[-1]["volume"] = 4_000_000
    peak_h = max(b["high"] for b in bars)
    metrics = sp.compute_swing_metrics(
        bars, live_price=peak_h * 0.98, live_vol=4_000_000, live_high=peak_h * 0.99, live_low=peak_h * 0.96, today_str="2027-06-01"
    )
    assert metrics is not None
    # Strictly excludes latest session from 20d baseline → exact 4.0×, NOT diluted!
    assert metrics["rvol20"] == 4.0
    cfg = sp.SwingBudget(bracket="swing", capital=210000, risk=1.0, allocation=15)
    sc, conv, ev, warn, plan = sp.score_swing_candidate(
        peak_h * 0.98, metrics, cfg, 2.0, 5, 1, "Risk-off"
    )
    assert any("52w high" in w for w in warn)
    assert sc <= 69.0  # >=2 warnings strictly capped
    assert plan is not None
    assert plan["loss"] <= 210000 * 0.01 + 0.05  # fee-aware sizing respects risk budget!
    assert plan["breakoutTrigger"] > peak_h
    assert plan["pullbackLow"] < plan["pullbackHigh"]
    assert plan["netRR"] > 0 and plan["breakevenWinRatePct"] is not None


def test_backtest_has_no_same_day_reentry_overlap(fixed_exit):
    base = datetime(2026, 7, 1).date()
    bars = []
    price = 100.0
    for i in range(160):
        delta = 1.2 if i % 3 != 0 else -1.5
        price = round(price + delta, 2)
        d = (base + timedelta(days=i)).isoformat()
        bars.append(
            dict(
                time=f"{d}T00:00:00+05:30",
                open=round(price - 0.3, 2),
                high=round(price + 1.5, 2),
                low=round(price - 1.5, 2),
                close=price,
                volume=1_000_000,
            )
        )
    cfg = sp.SwingBudget(bracket="custom", minDays=3, maxDays=6, capital=210000, risk=1.5, allocation=25)
    res = sp.run_swing_backtest(bars, cfg, stop_mult=1.5)
    assert res["tradesCount"] >= 2
    for prev, cur in zip(res["trades"], res["trades"][1:]):
        assert cur["entryDate"] > prev["exitDate"], f"Overlap: {prev} vs {cur}"
    assert "profitFactor" in res and "expectancyRs" in res and "buyAndHoldPct" in res


def test_entry_day_stop_loss_is_enforced(fixed_exit):
    base = datetime(2026, 7, 1).date()
    bars = []
    px = 100.0
    for i in range(85):
        delta = 1.0 if i % 3 != 0 else -1.2
        px = round(px + delta, 2)
        d = (base + timedelta(days=i)).isoformat()
        bars.append(
            dict(
                time=f"{d}T00:00:00+05:30",
                open=round(px - 0.1, 2),
                high=round(px + 1.0, 2),
                low=round(px - 1.0, 2),
                close=px,
                volume=1_000_000,
            )
        )
    # Inject a huge intraday crash right on bar 60 while keeping close bullish!
    bars[60]["low"] = 1.0
    bars[61]["low"] = 1.0
    bars[62]["low"] = 1.0
    cfg = sp.SwingBudget(bracket="custom", minDays=3, maxDays=6, capital=210000, risk=1.5, allocation=25)
    res = sp.run_swing_backtest(bars, cfg, stop_mult=1.5)
    assert any(t["reason"] == "Stop (entry day)" for t in res["trades"])
