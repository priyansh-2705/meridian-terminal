from datetime import datetime, timedelta
import json
import pytest
from fastapi.testclient import TestClient

from backend import api, quant_lab as ql, swing_plans as sp


def _write_series(root, day, sym, bars):
    d = root / day
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{sym}.json").write_text(json.dumps(bars), encoding="utf-8")


def _oscillating_bars(n=180, start=100.0, drift=0.4, drop_tail=False):
    base = datetime(2026, 3, 1).date()
    bars = []
    px = start
    for i in range(n):
        if drop_tail and n - 18 <= i < n - 1:
            px = max(35.0, px - 2.8)
            o = px + 1.5
        elif drop_tail and i == n - 1:
            # Stabilization reversal candle
            o = px - 0.5
            px = px + 2.2
        else:
            delta = drift * 2.2 if i % 3 != 0 else -drift * 2.6
            px = max(35.0, round(px + delta, 2))
            o = round(px - 0.25, 2)
        d = (base + timedelta(days=i)).isoformat()
        bars.append(
            dict(
                time=f"{d}T00:00:00+05:30",
                open=round(o, 2),
                high=round(max(o, px) + 1.6, 2),
                low=round(min(o, px) - 1.6, 2),
                close=round(px, 2),
                volume=1_000_000 if not (drop_tail and i == n - 1) else 2_000_000,
            )
        )
    return bars


@pytest.fixture
def fake_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(sp, "CACHE_ROOT", tmp_path)
    ql._cal_cache.clear()
    return tmp_path


def test_cross_stock_calibration_and_jump_exclusion(fake_cache):
    day = "2026-12-28"
    _write_series(fake_cache, day, "TREND1", _oscillating_bars(n=180, start=100, drift=0.55))
    _write_series(fake_cache, day, "TREND2", _oscillating_bars(n=180, start=150, drift=0.5))
    jumped = _oscillating_bars(n=180, start=200, drift=0.4)
    jumped[100]["close"] = round(jumped[99]["close"] * 0.5, 2)  # fake split cliff
    jumped[100]["low"] = jumped[100]["close"]
    jumped[100]["open"] = jumped[100]["close"]
    _write_series(fake_cache, day, "SPLITBAD", jumped)

    req = ql.QuantRequest(strategy="momentum", bracket="swing", capital=210000, risk=1.0, allocation=15, adaptive=False)
    rep = ql.run_calibration(req)
    assert rep["stocksTested"] == 2 and rep["stocksSkipped"] == 1
    assert rep["overall"]["trades"] == rep["inSample"]["trades"] + rep["outOfSample"]["trades"]
    assert sum(b["trades"] for b in rep["calibrationAll"]) == rep["overall"]["trades"]
    assert sum(b["trades"] for b in rep["calibrationOOS"]) == rep["outOfSample"]["trades"]
    assert rep["timeInMarketPct"] > 0
    if rep["overall"]["trades"] >= 10:
        mc = rep["monteCarlo"]
        assert mc is not None and mc["p95MaxDrawdownPct"] >= mc["medianMaxDrawdownPct"]
        assert mc["p95WorstStreak"] >= mc["medianWorstStreak"]


def test_recovery_scanner_finds_oversold_stabilizing_stock(fake_cache):
    day = "2026-12-28"
    # Preserve the pullback but provide a history of meaningful rallies.
    bars = _oscillating_bars(n=180, start=200, drift=0.35, drop_tail=True)
    for b in bars[:120:8]:
        b["high"] += 22
    _write_series(fake_cache, day, "RECOVER", bars)
    _write_series(fake_cache, day, "UPTREND", _oscillating_bars(n=180, start=100, drift=0.6, drop_tail=False))

    req = ql.QuantRequest(strategy="mean_reversion", bracket="swing", capital=210000, risk=1.0, allocation=15)
    rep = ql.scan_recovery_candidates(req)
    syms = [c["symbol"] for c in rep["candidates"]]
    assert "RECOVER" in syms
    assert "UPTREND" not in syms
    item = next(c for c in rep["candidates"] if c["symbol"] == "RECOVER")
    assert -42.0 <= item["drawdown60Pct"] <= -10.0
    assert item["target"] > item["entry"] > item["stop"]


def test_quant_api_validation_and_empty_cache(fake_cache):
    client = TestClient(api.app)
    assert client.post("/upstox/calibration", json={"execute": True}).status_code == 422
    assert client.post("/upstox/calibration", json={}).status_code == 503
    assert client.post("/upstox/recovery-scan", json={}).status_code == 503


def test_portfolio_cap_and_cache_invalidation_on_new_files(fake_cache):
    day = "2026-12-28"
    for i in range(12):
        _write_series(fake_cache, day, f"STK{i:02}", _oscillating_bars(n=180, start=100 + i, drift=0.5))
    req = ql.QuantRequest(strategy="momentum", bracket="swing", capital=210000, risk=1.0, allocation=15)
    r1 = ql.run_calibration(req)
    assert r1["stocksTested"] == 12
    assert r1["portfolio"]["maxSlots"] == 6
    assert r1["portfolio"]["maxConcurrent"] <= 6
    assert r1["portfolio"]["signalsSkippedNoCash"] >= 0

    # Adding a 13th file must invalidate the calibration cache immediately!
    _write_series(fake_cache, day, "STK12", _oscillating_bars(n=180, start=120, drift=0.5))
    r2 = ql.run_calibration(req)
    assert r2["stocksTested"] == 13


def test_experiments_and_symbol_events_rss(fake_cache, monkeypatch):
    day = "2026-12-28"
    _write_series(fake_cache, day, "STK01", _oscillating_bars(n=180, start=100, drift=0.55))
    _write_series(fake_cache, day, "STK02", _oscillating_bars(n=180, start=120, drift=0.5))
    req = ql.QuantRequest(strategy="momentum", bracket="swing", capital=210000, risk=1.0, allocation=15)
    exp = ql.run_experiments(req)
    assert len(exp["experiments"]) == 7
    assert [x["name"] for x in exp["experiments"][:2]] == ["Original targets", "Adaptive targets"]

    class FakeResp:
        content = b"""<rss><channel><item>
          <title>XYZ wins Rs 500 crore contract; Q2 results strong</title>
          <pubDate>Mon, 28 Dec 2026 09:00:00 GMT</pubDate>
          <link>https://example.org/news</link>
          <source>ET Markets</source>
        </item></channel></rss>"""
        def raise_for_status(self): pass

    monkeypatch.setattr(ql.httpx, "get", lambda *a, **kw: FakeResp())
    ev = ql.fetch_symbol_events("XYZ")
    assert ev["count"] == 1
    assert "Order Win" in ev["tags"] and "Results / Earnings" in ev["tags"]
