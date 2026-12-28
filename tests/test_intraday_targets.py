from datetime import datetime, timedelta
import pytest
from fastapi.testclient import TestClient

from backend import api, intraday_targets as it
from backend.market import IST


def _fake_5m_sessions(n_days=25, up_pct=1.2, dip_pct=0.5):
    bars = []
    base = datetime(2026, 11, 1).date()
    for d in range(n_days):
        day = (base + timedelta(days=d)).isoformat()
        px = 100.0
        for m in range(555, 920, 5):  # 09:15 -> 15:15 IST
            hh, mm = m // 60, m % 60
            hi = px * (1.0 + up_pct / 100.0) if m == 720 else px * 1.001
            lo = px * (1.0 - dip_pct / 100.0) if m == 660 else px * 0.999
            bars.append(
                dict(
                    time=f"{day}T{hh:02d}:{mm:02d}:00",
                    open=px,
                    high=hi,
                    low=lo,
                    close=px * 1.002 if m >= 720 else px,
                    volume=10000,
                )
            )
    return bars


def test_remaining_time_decay_shrinks_targets():
    morning = datetime(2026, 12, 28, 9, 30, tzinfo=IST)
    late = datetime(2026, 12, 28, 14, 45, tzinfo=IST)
    t_am = it.compute_tier_targets(100.0, 98.0, 104.2, "buy", morning, atr_pct=2.5, atr_used=0.3)
    t_pm = it.compute_tier_targets(100.0, 98.0, 104.2, "buy", late, atr_pct=2.5, atr_used=1.2)
    assert t_am["minutesLeft"] > t_pm["minutesLeft"]
    assert t_am["expectedRemPct"] > t_pm["expectedRemPct"]
    assert t_am["conservative"]["price"] < t_am["realistic"]["price"] <= t_am["aggressive"]["price"]
    assert t_pm["feasibility"] == "Ambitious"


def test_empirical_5m_hit_rate_stop_before_target():
    bars = _fake_5m_sessions(n_days=20, up_pct=3.0, dip_pct=2.5)
    req = it.IntradayTargetRequest(
        symbol="TEST",
        side="buy",
        entry=100.0,
        stop=98.5,  # -1.5% stop hit at m=660 BEFORE +3% high at m=720!
        aggressiveTarget=102.5,
        quantity=100,
        anchorMinute=615,
    )
    now = datetime(2026, 12, 28, 10, 15, tzinfo=IST)
    rep = it.evaluate_empirical_targets(bars, req, now)
    assert rep["sessionsTested"] == 20
    agg = rep["tiers"][-1]
    assert agg["rawHitRatePct"] == 100.0  # touched +3% later in day
    assert agg["stopFirstPct"] == 100.0   # BUT stop hit FIRST at 11:00 AM!
    assert agg["targetFirstPct"] == 0.0
    assert agg["expectedValueRs"] < 0


def test_intraday_targets_api_forbids_execute_flag():
    client = TestClient(api.app)
    assert (
        client.post(
            "/upstox/intraday-targets",
            json={
                "symbol": "BONFIG",
                "entry": 725,
                "stop": 712,
                "aggressiveTarget": 751,
                "quantity": 10,
                "execute": True,
            },
        ).status_code
        == 422
    )
