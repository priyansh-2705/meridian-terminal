from datetime import datetime, timedelta
import pytest
from fastapi.testclient import TestClient
from backend import api, market_plans as plans, market_check
from backend.market import IST

NOW = datetime(2026, 12, 28, 10, 0, tzinfo=IST)


@pytest.fixture(autouse=True)
def synthetic_history(monkeypatch):
    # Isolate ranking and journal tests from market data and the user's cache.
    monkeypatch.setattr(plans.room,"profile",lambda *args: dict(
        highs=[110,112,115],lows=[90,88,85],typical=.09,upper=.11,asof="2026-12-24"))


def quote(side=1, symbol="TEST", now=NOW, **patch):
    price = 100 + side * 3
    q = dict(
        symbol=symbol,
        price=price,
        series="EQ",
        trade=int(now.timestamp()),
        open=100,
        low=min(price, 100),
        high=max(price, 100),
        volume=6000000,
        average=100 + side,
        bid=price - 0.05 if side > 0 else price,
        ask=price if side > 0 else price + 0.05,
        tickPaise=5,
        lot=1,
        pct=3 * side,
        ceiling=120,
        floor=80,
    )
    return {**q, **patch}


def snapshot(rows, now=NOW):
    return dict(
        rows=rows,
        completed=int(now.timestamp()),
        busy=False,
        total=len(rows) + 6,
        processed=len(rows) + 6,
    )


def test_every_quote_ranked_or_explained():
    rows = [
        quote(side=1 if i % 2 else -1, symbol=f"STOCK{i:04}")
        for i in reversed(range(3258))
    ]
    rows[10]["series"] = "SM"
    rows[20]["trade"] = None
    out = plans.report(snapshot(rows), plans.Budget(), NOW)
    assert len(out["rows"]) == 3258
    assert out["total"] == 3264
    assert out["scored"] == 3257
    assert sum(out["counts"].values()) == 2
    assert sum(out["ranks"].values()) == 3256
    for side in ("buy", "sell"):
        picks = [x for x in out["rows"] if x.get("plan", {}).get("side") == side]
        assert picks[0]["symbol"] == ("STOCK0001" if side == "buy" else "STOCK0000")
        assert picks[-1]["rank"] == len(picks)
        assert all(x.get("plan") or x.get("reason") for x in out["rows"])


@pytest.mark.parametrize("side", [1, -1])
@pytest.mark.parametrize("tick", [1, 5, 10, 25])
def test_sizing_ticks_and_risk(side, tick):
    q = quote(side, tickPaise=tick, lot=3)
    budget = plans.Budget(capital=50000, risk=0.1, allocation=50, cost=18)
    p = plans.analyze(q, "intraday", NOW.date(), NOW, budget)["plan"]
    assert p["quantity"] % 3 == 0 and p["quantity"] > 0
    assert p["loss"] <= 50
    assert p["value"] + p["cost"] <= 25000
    assert p["gain"] >= 2 * p["loss"] - 0.001
    assert (p["target"] - p["entry"]) * side > 0
    assert (p["entry"] - p["stop"]) * side > 0
    assert (p["entry"] - q["price"]) * side > 0
    for key in ("target", "entry", "stop"):
        assert round(p[key] * 100) % tick == 0


@pytest.mark.parametrize(
    "patch",
    [
        {"trade": None},
        {"trade": int(NOW.timestamp()) - 61},
        {"trade": int(NOW.timestamp()) + 60},
        {"average": None},
        {"bid": None},
        {"ask": 120},
        {"lot": 1000000},
        {"ceiling": 104},
        {"pct": -3},
        {"volume": 0},
        {"tickPaise": None},
        {"high": 90},
        {"series": "BE"},
        {"low": 102},
    ],
)
def test_withheld(patch):
    r = plans.report(snapshot([quote(**patch)]), plans.Budget(), NOW)["rows"][0]
    assert r["reason"] and "plan" not in r


def test_preview_expires_at_open_then_waits_for_range():
    last = NOW.replace(day=24, hour=15)
    before = NOW.replace(hour=9, minute=14)
    rows = [quote(now=last, bid=None)]
    old = plans.report(snapshot(rows, before), plans.Budget(), before)
    assert old["mode"] == "preview" and old["ranks"]["buy"] == 1
    assert old["until"] == int(before.timestamp()) + 60
    opened = before + timedelta(minutes=1)
    assert (
        plans.report(snapshot(rows, opened), plans.Budget(), opened)["ranks"]["buy"]
        == 0
    )
    for at in [opened, NOW.replace(hour=15)]:
        out = plans.report(snapshot([quote(now=at)], at), plans.Budget(), at)
        assert out["ranks"]["buy"] == 0
    gone = plans.report(snapshot(rows, before), plans.Budget(), NOW)
    assert gone["expired"] and not gone["ranks"]["buy"]


def test_price_change_after_close_and_quote_identity():
    row = {"ohlc": {"close": 572}, "last_price": 572, "net_change": 30}
    assert market_check.previous_close(row) == 542
    assert market_check.previous_close({"ohlc": {"close": 98}, "last_price": 101}) == 98


@pytest.fixture(autouse=True)
def isolate_journal(tmp_path, monkeypatch):
    monkeypatch.setattr(plans, "JOURNAL_PATH", tmp_path / "signal_journal.json")


def test_api_validation_and_read_only(monkeypatch):
    monkeypatch.setattr(plans.board, "read", lambda: snapshot([]))
    client = TestClient(api.app)
    for body in (
        {"capital": -1},
        {"risk": 20},
        {"allocation": 101},
        {"cost": -1},
        {"execute": True},
    ):
        assert client.post("/upstox/plans", json=body).status_code == 422
    assert client.post("/upstox/plans", json={}).json()["rows"] == []


def test_mis_charges_and_small_order_fee_drag():
    est = plans.estimate_mis_charges(entry=500, exit_price=520, qty=20, side="buy")
    assert est["statutory"] > 0
    assert est["withBrokerage"] > est["statutory"]
    # ₹10,000 order incurs ~0.05% per leg brokerage (~₹10 total) + statutory fees
    assert 5 < est["withBrokerage"] < 55
    assert est["breakevenBps"] > 5


def test_order_imbalance_breadth_and_conviction():
    b_qty, s_qty, imb = market_check.order_imbalance(
        {"total_buy_quantity": 3000, "total_sell_quantity": 1000}
    )
    assert (b_qty, s_qty, imb) == (3000, 1000, 0.5)
    assert market_check.order_imbalance({}) == (None, None, None)

    bear_rows = [quote(side=-1, symbol=f"B{i}") for i in range(45)] + [
        quote(side=1, symbol=f"G{i}") for i in range(15)
    ]
    breadth = plans.compute_breadth(bear_rows)
    assert breadth["regime"] == "Risk-off"
    assert breadth["advances"] == 15 and breadth["declines"] == 45

    out = plans.report(snapshot(bear_rows), plans.Budget(), NOW)
    top_buy = next(r for r in out["rows"] if r["symbol"].startswith("G"))
    top_sell = next(r for r in out["rows"] if r.get("plan", {}).get("side") == "sell")
    assert top_buy["regimeAligned"] is False
    assert top_buy["conviction"] == "Watch only" and "plan" not in top_buy
    assert top_sell["regimeAligned"] is True
    assert top_sell["qualityScore"] > top_buy["qualityScore"]


def test_daily_context_rvol_atr_and_ema():
    base = datetime(2026, 11, 20).date()
    bars = []
    for i in range(25):
        day = (base + timedelta(days=i)).isoformat()
        close = 100.0 + i * 0.5
        bars.append(
            {
                "time": f"{day}T00:00:00+05:30",
                "open": close - 0.5,
                "high": close + 1.5,
                "low": close - 1.5,
                "close": close,
                "volume": 1_000_000,
            }
        )
    live_q = {"price": 115.0, "volume": 500_000, "high": 116.0, "low": 110.0}
    ctx = plans._compute_daily_context(bars, live_q, NOW)  # 10:00 IST = 45/375 of day
    assert ctx["sessions"] == 25
    assert ctx["rvol"] > 2.0  # paced projection ~4.17M vs 1.0M avg
    assert ctx["atr14"] == pytest.approx(3.0, abs=0.2)
    assert ctx["atrUsed"] == pytest.approx(2.0, abs=0.2)
    assert ctx["dailyTrend"] == "Above EMA20"


def test_signal_journal_skips_preview_and_tracks_outcomes():
    # Preview scan must NEVER log signals
    prev_time = NOW.replace(hour=8, minute=30)
    last_trade = NOW.replace(day=24, hour=15)
    plans.report(snapshot([quote(now=last_trade, bid=None)], prev_time), plans.Budget(), prev_time)
    assert plans.journal_summary(prev_time.date().isoformat())["totalLogged"] == 0

    # Live intraday scan logs first sighting and transitions Pending -> Open -> Hit target
    q1 = quote(symbol="ALPHA", price=103, high=103, low=100, open=100, average=101, pct=3)
    out1 = plans.report(snapshot([q1], NOW), plans.Budget(), NOW)
    j1 = out1["journal"]
    assert j1["totalLogged"] == 1 and j1["pending"] == 1 and j1["winRate"] is None
    plan = out1["rows"][0]["plan"]

    # Trigger entry
    t2 = NOW + timedelta(seconds=30)
    q2 = quote(symbol="ALPHA", now=t2, price=plan["entry"] + 0.1, high=plan["entry"] + 0.2, low=100)
    j2 = plans.report(snapshot([q2], t2), plans.Budget(), t2)["journal"]
    assert j2["open"] == 1

    # Hit target
    t3 = NOW + timedelta(seconds=60)
    q3 = quote(symbol="ALPHA", now=t3, price=plan["target"] + 0.1, high=plan["target"] + 0.2, low=100)
    j3 = plans.report(snapshot([q3], t3), plans.Budget(), t3)["journal"]
    assert j3["hitTarget"] == 1 and j3["winRate"] is None  # < 10 resolved


def test_preview_suppresses_fake_after_hours_imbalance_and_gap_skip():
    prev_time = NOW.replace(hour=8, minute=30)
    last_trade = NOW.replace(day=24, hour=15)
    q = quote(now=last_trade, bid=None, buyQty=1000, sellQty=0, imbalance=1.0)
    out = plans.report(snapshot([q], prev_time), plans.Budget(), prev_time)
    r = out["rows"][0]
    assert r["imbalance"] is None  # suppressed in preview mode!
    assert r["plan"]["netRR"] > 0 and r["plan"]["breakevenWinRatePct"] is not None

    # Gap >1% past trigger should be skipped, NOT falsely recorded as filled
    q_live = quote(symbol="GAPPER", price=103, high=103, low=100, open=100, average=101, pct=3)
    out_live = plans.report(snapshot([q_live], NOW), plans.Budget(), NOW)
    entry = out_live["rows"][0]["plan"]["entry"]
    t2 = NOW + timedelta(seconds=30)
    q_gap = quote(symbol="GAPPER", now=t2, price=round(entry * 1.025, 2), high=round(entry * 1.03, 2), low=100)
    j = plans.report(snapshot([q_gap], t2), plans.Budget(), t2)["journal"]
    assert j["open"] == 0 and j["untriggered"] == 1


def test_signal_journal_blocks_entries_after_3pm_and_squares_off_at_315pm():
    # 1. Log a Pending trigger at 14:30 IST
    t_open = NOW.replace(hour=14, minute=30)
    q1 = quote(symbol="LATE", now=t_open, price=103, high=103, low=100, open=100, average=101, pct=3)
    out1 = plans.report(snapshot([q1], t_open), plans.Budget(), t_open)
    entry = out1["rows"][0]["plan"]["entry"]

    # 2. At 15:05 IST (closedEntries), even if price crosses entry, it must NEVER open!
    t_after3 = NOW.replace(hour=15, minute=5)
    q2 = quote(symbol="LATE", now=t_after3, price=entry + 0.1, high=entry + 0.2, low=100)
    j_after3 = plans.report(snapshot([q2], t_after3), plans.Budget(), t_after3)["journal"]
    assert j_after3["open"] == 0 and j_after3["untriggered"] == 1

    # 3. Log a valid open trade at 14:35, then verify 15:16 IST force-closes it
    q3 = quote(symbol="SQOFF", now=t_open, price=103, high=103, low=100, open=100, average=101, pct=3)
    out3 = plans.report(snapshot([q3], t_open), plans.Budget(), t_open)
    e3 = out3["rows"][0]["plan"]["entry"]
    t_trig = NOW.replace(hour=14, minute=35)
    q3_trig = quote(symbol="SQOFF", now=t_trig, price=e3 + 0.05, high=e3 + 0.1, low=100)
    assert plans.report(snapshot([q3_trig], t_trig), plans.Budget(), t_trig)["journal"]["open"] == 1
    t_sq = NOW.replace(hour=15, minute=16)
    q3_sq = quote(symbol="SQOFF", now=t_sq, price=e3 + 0.2, high=e3 + 0.3, low=100)
    j_sq = plans.report(snapshot([q3_sq], t_sq), plans.Budget(), t_sq)["journal"]
    assert j_sq["open"] == 0 and j_sq["closedCutoff"] == 1
