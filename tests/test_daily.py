from datetime import date, timedelta
from threading import Event

import pytest
from fastapi import HTTPException

from backend import daily

DAY = "2026-12-24"


def quote(symbol="ABC", **changes):
    return {
        "symbol": symbol,
        "series": "EQ",
        "lastTradedPrice": 100,
        "perChange": 5,
        "perChange30d": 15,
        "lowPrice": 95,
        "highPrice": 100,
        "volume": 1_000_000,
        "latestTimestamp": DAY + " 16:00:00",
        **changes,
    }


def test_snapshot_rules():
    assert daily.screen(quote(), DAY)["score"] == 100
    assert (
        daily.screen(
            quote(highPrice=105, lowPrice=100, perChange=-5, perChange30d=-15), DAY
        )["score"]
        == -100
    )
    assert daily.screen(quote(perChange30d=None), DAY)["score"] is None
    assert daily.screen(quote(latestTimestamp=DAY + " 11:00:00"), DAY)["score"] is None
    for changes in (
        {"series": "BE"},
        {"perChange": 10},
        {"perChange30d": -10},
        {"volume": 2},
    ):
        assert daily.screen(quote(**changes), DAY)["reason"]


def test_full_scan_deduplicates_and_limits_expensive_checks(monkeypatch):
    def batch(prefix):
        data = [
            quote(prefix + str(i))
            if i % 2
            else quote(
                prefix + str(i),
                lowPrice=100,
                highPrice=110,
                perChange=-4,
                perChange30d=-14,
            )
            for i in range(89)
        ]
        return [*data, data[1]]

    monkeypatch.setattr(daily, "prefix_rows", batch)
    monkeypatch.setattr(daily.swing, "session", lambda: DAY)
    monkeypatch.setattr(
        daily,
        "confirm",
        lambda row, day: {"detail": {"score": 100 if row["score"] > 0 else -100}},
    )
    report = daily.build(DAY, lambda **kw: None, Event())
    assert report["total"] == 89 * 36
    checked = [r for r in report["rows"] if "detail" in r]
    assert len(checked) == 30 and sum(r["score"] < 0 for r in checked) == 15
    assert all(r["reason"] or "detail" in r for r in report["rows"])
    monkeypatch.setattr(daily.swing, "session", lambda: "2026-12-28")
    with pytest.raises(HTTPException):
        daily.build(DAY, lambda **kw: None, Event())


def test_incomplete_universe_withholds_report(monkeypatch):
    monkeypatch.setattr(daily, "prefix_rows", lambda prefix: [quote(prefix)])
    with pytest.raises(HTTPException):
        daily.build(DAY, lambda **kw: None, Event())


def test_daily_cache_and_rollover(tmp_path, monkeypatch):
    today = date.today().isoformat()
    cache = tmp_path / "report.json"
    calls = []

    def generate(day, *args):
        calls.append(day)
        return {
            "asof": day,
            "checks": 0,
            "total": 0,
            "version": daily.VERSION,
            "rows": [],
            "finished": day,
        }

    monkeypatch.setattr(daily, "build", generate)
    monkeypatch.setattr(daily.swing, "session", lambda: today)
    instance = daily.DailyScan(cache)
    instance.refresh()
    restored = daily.DailyScan(cache)
    restored.refresh()
    assert (
        restored.snapshot(today)["unchanged"]
        and restored.snapshot(today)["report"] is None
    )
    assert restored.snapshot()["report"]["asof"] == today
    future = (date.today() + timedelta(days=1)).isoformat()
    monkeypatch.setattr(daily.swing, "session", lambda: future)
    restored.refresh()
    assert calls == [today, future]
    restored.progress(phase="waiting")
    assert restored.snapshot()["report"] is None


def test_regular_opening_cutoff():
    assert daily.deadline(DAY).isoformat() == "2026-12-28T09:15:00+05:30"
    assert daily.deadline("2026-12-28").date() == date(2026, 12, 29)


def test_capped_prefix_is_subdivided(monkeypatch):
    def fake(_host, _name, arguments, ttl):
        prefix = arguments["symbolFilter"]
        return {
            "stocks": [quote("AAA")] * 500 if prefix == "A" else [quote(prefix + "Z")]
        }

    monkeypatch.setattr(daily.nse.nse, "call", fake)
    assert "ABZ" in [r["symbol"] for r in daily.prefix_rows("A")]
