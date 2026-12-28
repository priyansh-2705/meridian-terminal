"""Daily two-stage NSE market screen for non-commercial paper research."""

import json
import os
import re
import string
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, time, timedelta
from pathlib import Path
from threading import Event, Lock, Thread

from fastapi import APIRouter, HTTPException

from . import nse, swing
from .market import IST

router = APIRouter(prefix="/nse", tags=["Daily research"])
PREFIXES = string.ascii_uppercase + string.digits
DEPTH = 15
VERSION = 1


def prefix_rows(prefix):
    data = nse.nse.call(
        nse.CM, "cm_get_equity_stocks", {"limit": 500, "symbolFilter": prefix}, ttl=900
    )
    items = nse.rows(data, "stocks")
    valid = [
        row
        for row in items
        if isinstance(row.get("symbol"), str)
        and row["symbol"].startswith(prefix)
        and re.fullmatch(nse.SYMBOL, row["symbol"])
    ]
    if len(items) >= 500:
        if len(prefix) >= 4:
            raise HTTPException(
                503, "A symbol prefix still hits the NSE limit. Scan incomplete."
            )
        # Retain exact matches and subdivide a capped range.
        for suffix in PREFIXES + "&.-":
            valid.extend(prefix_rows(prefix + suffix))
    return valid


def screen(row, day):
    q = nse.equity_row(row)
    symbol = row["symbol"]
    base = {
        "symbol": symbol,
        "series": row.get("series") or "",
        "score": None,
        "reason": "",
    }
    if not q:
        return {**base, "reason": "No valid price"}
    close = q["price"]
    change = q["pct"]
    month = nse.number(row.get("perChange30d"))
    value = close * (q["volume"] or 0)
    base.update(price=close, change=change, month=month, value=round(value))
    if not q["asof"] or q["asof"][:10] != day or q["asof"][11:16] < "15:30":
        return {**base, "reason": "No matching post-close snapshot"}
    if change is None or month is None or not q["volume"]:
        return {**base, "reason": "Incomplete momentum or volume data"}
    high, low = q["high"], q["low"]
    if not high or not low or not low <= close <= high or high == low:
        return {**base, "reason": "No reliable daily range"}
    momentum = max(-1, min(1, month / 15))
    move = max(-1, min(1, change / 5))
    location = 2 * (close - low) / (high - low) - 1
    base["score"] = round(45 * momentum + 30 * move + 25 * location, 2)
    if q["series"] != "EQ":
        base["reason"] = "Outside regular EQ series"
    elif close < 20 or value < 50_000_000:
        base["reason"] = "Below price or liquidity floor"
    elif abs(change) >= 9.5 or abs(month) >= 60:
        base["reason"] = "Extreme move or possible price discontinuity"
    elif month * change <= 0 or abs(base["score"]) < 35:
        base["reason"] = "No consistent directional setup"
    return base


def rank(stocks):
    eligible = [r for r in stocks if not r["reason"] and r["score"] is not None]
    chosen = []
    for sign in (1, -1):
        side = sorted(
            (r for r in eligible if r["score"] * sign > 0),
            key=lambda r: (-sign * r["score"], -r["value"], r["symbol"]),
        )
        chosen.extend(side[:DEPTH])
        for row in side[DEPTH:]:
            row["reason"] = "Outside top 15 on this side"
    return chosen


def confirm(row, day):
    report = swing.analysis(row["symbol"], date.fromisoformat(day))
    if report["symbol"] != row["symbol"] or report["asof"] != day:
        return {"reason": "Symbol or date mismatch"}
    score = report["score"]
    reason = ""
    if (
        report["atr"] <= 0
        or report["close"] <= 2 * report["atr"]
        or not report["relative"]
    ):
        reason = "No usable volatility or volume baseline"
    elif score * (1 if row["score"] > 0 else -1) < 50:
        reason = "50-session trend did not confirm"
    elif abs(row["price"] / report["close"] - 1) > 0.03:
        reason = "Snapshot differs from published close by over 3%"
    elif row["score"] > 0 and (report["rsi"] >= 75 or report["relative"] < 1):
        reason = "Extended RSI or below-average volume"
    return {
        "reason": reason,
        "detail": {
            k: report[k]
            for k in (
                "close",
                "volume",
                "atr",
                "support",
                "resistance",
                "score",
                "rsi",
                "relative",
                "facts",
                "pattern",
                "trend",
                "closes",
            )
        },
    }


def build(day, progress, stop):
    raw = {}
    completed = 0
    progress(
        phase="screening", asof=day, prefixes=0, total=0, checked=0, checks=0, error=""
    )
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(prefix_rows, key): key for key in PREFIXES}
        try:
            for task in as_completed(futures):
                if stop.is_set():
                    raise InterruptedError
                for row in task.result():
                    key = row["symbol"]
                    if key not in raw or row.get("series") == "EQ":
                        raw[key] = row
                completed += 1
                progress(prefixes=completed, total=len(raw))
        finally:
            for task in futures:
                task.cancel()
    stocks = [screen(row, day) for row in raw.values()]
    matched = sum(
        r["reason"] not in {"No matching post-close snapshot", "No valid price"}
        for r in stocks
    )
    if len(stocks) < 1000 or matched < len(stocks) * 0.8:
        raise HTTPException(
            503,
            "NSE cash and daily files are incomplete or cover different sessions. Waiting for the next publication.",
        )
    shortlist = rank(stocks)
    progress(phase="confirming", checks=len(shortlist), checked=0, total=len(stocks))
    failures = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = {pool.submit(confirm, r, day): r for r in shortlist}
        try:
            for i, job in enumerate(as_completed(jobs), 1):
                if stop.is_set():
                    raise InterruptedError
                row = jobs[job]
                try:
                    row.update(job.result())
                except HTTPException as exc:
                    if exc.status_code in (409, 429):
                        raise
                    row["reason"] = str(exc.detail)
                    failures += int(exc.status_code >= 500)
                progress(checked=i)
        finally:
            for job in jobs:
                job.cancel()
    if failures:
        raise HTTPException(
            503, "Some NSE history checks failed. The scan will retry automatically."
        )
    if swing.session() != day:
        raise HTTPException(
            409, "NSE published a new session during the scan. Refreshing."
        )
    stocks.sort(key=lambda r: r["symbol"])
    return {
        "version": VERSION,
        "asof": day,
        "finished": datetime.now(IST).isoformat(),
        "total": len(stocks),
        "checks": len(shortlist),
        "rows": stocks,
    }


def deadline(day):
    """NSE/CMTR/71775. Outside the calendar use the next weekday as a cutoff."""
    holidays = {
        "2026-" + md
        for md in (
            "01-26",
            "03-03",
            "03-26",
            "03-31",
            "04-03",
            "04-14",
            "05-01",
            "05-28",
            "06-26",
            "09-14",
            "10-02",
            "10-20",
            "11-10",
            "11-24",
            "12-25",
        )
    }
    upcoming = date.fromisoformat(day) + timedelta(days=1)
    while upcoming.weekday() >= 5 or upcoming.isoformat() in holidays:
        upcoming += timedelta(days=1)
    return datetime.combine(upcoming, time(9, 15), tzinfo=IST)


class DailyScan:
    def __init__(self, cache):
        self.path = cache
        self.lock = Lock()
        self.stop = Event()
        self.wake = Event()
        self.thread = None
        self.status = {
            "phase": "waiting",
            "error": "",
            "prefixes": 0,
            "checks": 0,
            "checked": 0,
            "total": 0,
        }
        self.report = None

    def progress(self, **kw):
        with self.lock:
            self.status.update(kw)

    def start(self):
        with self.lock:
            if self.thread and self.thread.is_alive():
                return
            self.stop.clear()
            self.thread = Thread(target=self.worker, name="nse-daily", daemon=True)
            self.thread.start()

    def worker(self):
        while not self.stop.is_set():
            try:
                self.refresh()
            except InterruptedError:
                return
            except (
                HTTPException,
                OSError,
                ValueError,
                KeyError,
                TypeError,
                RuntimeError,
            ) as exc:
                message = (
                    exc.detail
                    if isinstance(exc, HTTPException)
                    else "Daily scan unavailable. Check local storage and NSE connectivity."
                )
                self.progress(phase="waiting", error=message)
            if self.stop.is_set():
                return
            self.wake.wait(900)
            self.wake.clear()

    def refresh(self):
        if not self.report:
            self.progress(phase="checking", error="")
        day = swing.session()
        if not self.report and self.path.exists():
            try:
                saved = json.loads(self.path.read_text(encoding="utf8"))
                if (
                    saved["version"] == VERSION
                    and saved["asof"] == day
                    and saved["total"] == len(saved["rows"])
                ):
                    self.report = saved
            except (OSError, ValueError, KeyError, TypeError):
                pass
        if not self.report or self.report["asof"] != day:
            if datetime.now(IST) >= deadline(day):
                raise HTTPException(
                    503,
                    "Waiting for the next NSE daily publication. No current opening plan.",
                )
            report = build(day, self.progress, self.stop)
            self.path.parent.mkdir(exist_ok=True, parents=True)
            temp = self.path.with_suffix(f".{os.getpid()}.tmp")
            temp.write_text(
                json.dumps(report, allow_nan=False, separators=(",", ":")),
                encoding="utf8",
            )
            temp.replace(self.path)
            self.report = report
        self.progress(
            phase="ready",
            asof=day,
            prefixes=len(PREFIXES),
            total=self.report["total"],
            checks=self.report["checks"],
            checked=self.report["checks"],
            error="",
        )

    def close(self):
        self.stop.set()
        self.wake.set()

    def snapshot(self, known=None):
        with self.lock:
            report = self.report if self.status["phase"] == "ready" else None
            unchanged = bool(report and report["finished"] == known)
            return {
                **self.status,
                "prefixCount": len(PREFIXES),
                "deadline": deadline(report["asof"]).isoformat() if report else None,
                "unchanged": unchanged,
                "report": None if unchanged else report,
            }


root = Path(os.getenv("LOCALAPPDATA", Path.home())) / "Meridian"
daily = DailyScan(root / "daily-screen.json")


@router.get("/daily")
def daily_status(known: str | None = None):
    daily.start()
    return daily.snapshot(known)


@router.post("/daily/retry")
def retry():
    daily.start()
    if daily.snapshot()["phase"] == "waiting":
        daily.wake.set()
    return {"ok": True}


if __name__ == "__main__":
    daily.refresh()
    print({k: v for k, v in daily.snapshot().items() if k != "report"})
    for r in daily.report["rows"]:
        if not r["reason"]:
            print(r["symbol"], r["score"], r["detail"]["score"])
