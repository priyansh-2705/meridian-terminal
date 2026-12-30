from datetime import datetime, timedelta
import json
import pytest
from backend import room, market_plans as mp, swing_plans as sp, quant_lab as ql, paper_forward as pf
from backend.market import IST

NOW = datetime(2026,12,28,10,tzinfo=IST)


def history():
    return [dict(time=(NOW.date()-timedelta(days=253-i)).isoformat(),
                 open=100,close=100,high=103,low=97,volume=1000000)
            for i in range(250)]


def test_causal_profile():
    bars = history()
    prof = room.day_profile(bars, "2026-12-28")
    assert prof["sessions"]==250
    assert room.day_profile(bars+[dict(bars[-1],time="2026-12-28",high=888)],"2026-12-28")==prof
    assert not room.day_profile(bars,"2027-01-15")
    assert not room.day_profile(bars[:12],"2026-12-28")


@pytest.mark.parametrize("d",[1,-1])
def test_level_time_band_and_tick(d):
    prof=room.day_profile(history(),"2026-12-28")
    def target(minutes,band):
        return room.day_target(100+d,100,"buy" if d==1 else "sell",101,99,100,5,prof,minutes,band)[0]
    early=target(300,100+d*10)
    late=target(20,100+d*10)
    assert early==100+d*2.95
    assert d*(early-late)>0
    assert target(300,100+d*1.56)==100+d*1.50
    assert round(late*100)%5==0


def test_no_annual_breakout_from_trigger_alone():
    hist=room.day_profile(history(),"2026-12-28")
    assert not room.day_target(103.05,102,"buy",103,100,100,5,hist,300,120)
    assert not room.day_target(96.95,98,"sell",100,97,100,5,hist,300,80)
    assert not room.day_target(105,104,"buy",105,97,100,5,hist,300,120)


def test_full_report_sizes_by_fees_and_rejects_late_signal(tmp_path,monkeypatch):
    monkeypatch.setattr(sp,"CACHE_ROOT",tmp_path)
    monkeypatch.setattr(mp,"JOURNAL_PATH",tmp_path/"journal.json")
    monkeypatch.setattr(mp.upstox,"env_token",lambda:None)
    def plan(now):
        quote=dict(symbol="TEST",series="EQ",price=101,open=99.5,low=99.5,high=101,
                   volume=3000000,average=99.9,bid=100.95,ask=101,trade=now.timestamp(),
                   pct=2.8,tickPaise=5,lot=3,ceiling=120,floor=80)
        snap=dict(rows=[quote],total=1,processed=1,busy=False,completed=now.timestamp())
        return mp.report(snap,mp.Budget(cost=0,capital=210000,allocation=40),now)["rows"][0]
    assert "plan" not in plan(NOW)
    sp._write_cached_bars("TEST","2026-12-28",history())
    p=plan(NOW)["plan"]
    assert p["target"]<103 and p["loss"]<=1050 and p["quantity"]%3==0
    assert p["cost"]>=p["estCharges"]["withBrokerage"] and p["gain"]>=p["loss"]*room.DAY_RR
    assert json.loads(mp.JOURNAL_PATH.read_text())[0]["target"]==p["target"]
    assert "plan" not in plan(NOW.replace(hour=14,minute=59))


def test_delivery_caps_and_costs():
    bars=history()
    assert sp.swing_exit(bars,102,2,15,2,50,.001) is None
    assert sp.swing_exit(bars,100,1.45,15,2,1000,.001)==102.9
    assert sp.swing_exit(bars,100,1,15,2,100,.001,ceiling=100.5) is None
    assert not sp.swing_exit(bars,100,1,15,2,1,.001)
    assert room.swing_target(bars,100,2,15,2,5)[0]==102.95


def test_nifty_stale_and_newer_than_signal(monkeypatch):
    monkeypatch.setattr(ql,"_load_index_context",lambda:({"2026-12-23":True,"2026-12-28":True},{},[]))
    assert pf._latest_nifty_regime(NOW)[0] is None
    assert pf.previous_session(NOW)=="2026-12-24"


def test_adaptive_win_rate_counts_timed_exits(monkeypatch):
    items=[dict(version=room.VERSION,session="2026-12-28",status="Closed (15:15)",net=x)
           for x in [12]*3+[-5]*7]
    items.append(dict(session="2026-12-28",status="Hit target"))
    monkeypatch.setattr(mp,"_load_journal",lambda:items)
    assert mp.journal_summary()["winRate"]==30


def test_upstox_standard_intraday_brokerage():
    fees = mp.estimate_mis_charges(100,100,100,"buy")
    assert fees["withBrokerage"]-fees["statutory"]==pytest.approx(23.60,abs=.01)
