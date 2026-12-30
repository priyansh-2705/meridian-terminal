"""Automated forward paper-trading engine for Momentum + NIFTY 50 > EMA50 (5–15d).

STRICTLY VIRTUAL / PAPER ONLY (zero real broker order calls, zero credentials
used for trading). Persists atomically to backups/paper_forward_test.json so
restarts never lose positions or duplicate virtual trades.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
import json
import math
import logging
from . import notifications
import os
from pathlib import Path
import threading
import time
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from . import market_check, quant_lab as ql, swing_plans as sp, upstox
from .market import IST

router = APIRouter(prefix="/upstox", tags=["Upstox forward paper test"])

STATE_PATH = Path(__file__).resolve().parent.parent / "backups" / "paper_forward_test.json"
DEFAULT_CAPITAL = 210_000.0
MAX_SLOTS = 6
ALLOC_PCT = 15.0
RISK_PCT = 1.0
MAX_HOLD_DAYS = 15
STOP_MULT = 2.0
SLIP_BPS = 10

_lock = threading.Lock()


def _default_state() -> dict[str, Any]:
    return {
        "enabled": True,
        "mode": "PAPER_ONLY_NO_REAL_ORDERS",
        "strategy": "Momentum + NIFTY 50 > EMA50 (5–15d swing)",
        "startingCapital": DEFAULT_CAPITAL,
        "cash": DEFAULT_CAPITAL,
        "equity": DEFAULT_CAPITAL,
        "peakEquity": DEFAULT_CAPITAL,
        "maxDrawdownPct": 0.0,
        "totalFees": 0.0,
        "maxSlots": MAX_SLOTS,
        "allocationPct": ALLOC_PCT,
        "riskPct": RISK_PCT,
        "slippageBps": SLIP_BPS,
        "openPositions": [],
        "closedTrades": [],
        "activityLog": [],
        "lastEntryDay": None,
        "lastCheckAt": None,
        "niftyStatus": None,
        "createdAt": datetime.now(IST).isoformat(),
    }


def load_state() -> dict[str, Any]:
    if not STATE_PATH.exists():
        return _default_state()
    data = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("openPositions"), list):
        raise ValueError("Invalid paper ledger. Restore a verified backup.")
    return data


def save_state(state: dict[str, Any]) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    os.replace(tmp, STATE_PATH)


def fresh(q, now):
    if not q:
        return False
    price, trade = q.get("price"), q.get("trade")
    return bool(isinstance(price, (int, float)) and math.isfinite(price) and price > 0
                and isinstance(trade, (int, float)) and 0 <= now.timestamp() - trade <= 60
                and market_check.freshness(trade, now) == "Recent")


def _log(state: dict[str, Any], message: str) -> None:
    ts = datetime.now(IST).strftime("%Y-%m-%d %H:%M IST")
    state["activityLog"].append(f"[{ts}] {message}")
    state["activityLog"] = state["activityLog"][-80:]


def previous_session(now):
    d = now.date()-timedelta(days=1)
    while market_check.deadline((d-timedelta(days=1)).isoformat()).date()!=d:
        d -= timedelta(days=1)
    return d.isoformat()


def refresh_index(now):
    """Refresh only completed NIFTY candles. Never block existing position exits."""
    try:
        expected=previous_session(now)
        history,_,_=ql._load_index_context()
        if expected in history:
            return
        raw=upstox.history_for(upstox.env_token(),"NIFTY50",unit="days",interval=1,months=12)
        bars=[b for b in sp._sanitize_bars(raw["bars"]) if b["time"][:10]<=expected]
        if len(bars)<51 or bars[-1]["time"][:10]!=expected:
            return
        folder=ql.INDEX_ROOT/now.date().isoformat()
        folder.mkdir(parents=True,exist_ok=True)
        tmp=folder/"NIFTY50.tmp"
        tmp.write_text(json.dumps(bars),encoding="utf8")
        os.replace(tmp,folder/"NIFTY50.json")
    except Exception as exc:
        logging.warning("NIFTY history refresh unavailable (%s)",type(exc).__name__)


def _latest_nifty_regime(now) -> tuple[bool | None, str]:
    nifty_bull, _, sectors = ql._load_index_context()
    if nifty_bull:
        latest_day = previous_session(now)
        if latest_day not in nifty_bull:
            return None, f"Waiting for NIFTY 50 close on {latest_day}"
        is_bull = bool(nifty_bull[latest_day])
        n_row = next((s for s in sectors if s["index"] == "NIFTY50"), None)
        extra = f" ({n_row['close']})" if n_row else ""
        return is_bull, f"{'Above' if is_bull else 'Below'} EMA50 as of {latest_day}{extra}"
    return None, "NIFTY 50 daily cache unavailable"


def _trading_days_held(entry_day: str, today: date) -> int:
    try:
        d0 = date.fromisoformat(entry_day[:10])
    except ValueError:
        return 1
    days = 0
    cur = d0
    from datetime import timedelta

    while cur <= today:
        if cur.weekday() < 5:
            days += 1
        cur += timedelta(days=1)
    return max(1, days)


def evaluate_step(
    now: datetime | None = None,
    quote_map: dict[str, dict] | None = None,
    allow_entries: bool = True,
) -> dict[str, Any]:
    """Run one deterministic virtual paper-trading evaluation step.

    Safe to call repeatedly: never duplicates entries on the same day,
    checks stop-loss strictly before target, and deducts exact CNC fees.
    """
    now = now or datetime.now(IST)
    today_str = now.date().isoformat()
    in_session = market_check.market_hours(now)
    mins = now.hour * 60 + now.minute
    slip = SLIP_BPS / 10000.0

    with _lock:
        state = load_state()
        if not state.get("enabled", True):
            return state

        previous = list(state["activityLog"])
        nifty_ok, nifty_msg = None, state.get("niftyStatus", "Awaiting session")
        if allow_entries and in_session and state.get("lastEntryDay") != today_str:
            nifty_ok, nifty_msg = _latest_nifty_regime(now)
            state["niftyStatus"] = nifty_msg
        state["lastCheckAt"] = now.isoformat()

        # Use supplied quotes (tests) or verified Upstox board snapshot
        if quote_map is None:
            snapshot = market_check.board.read() if in_session and upstox.env_token() else {}
            quote_map = {} if snapshot.get("error") else {r["symbol"]: r for r in snapshot.get("rows", [])}
            if not quote_map:
                allow_entries = False
            if in_session and state["openPositions"]:
                from .upstox_ticks import prices
                feed = prices.read()
                for pos in state["openPositions"]:
                    sym = pos["symbol"]
                    tick = feed["ticks"].get(sym)
                    old = quote_map.get(sym, {})
                    if tick and tick[1]/1000 > (old.get("trade") or 0):
                        current = old if fresh(old, now) else {}
                        quote_map[sym] = dict(current, price=tick[0], trade=tick[1]/1000)

        quote_map = {sym:q for sym,q in quote_map.items() if in_session and fresh(q, now)}
        if quote_map:
            state["lastMarketEvaluation"] = now.isoformat()
        state["evaluationStatus"] = ("Outside session" if not in_session else
                                     "Evaluated" if quote_map else "Waiting for fresh quotes")
        state["skippedSymbols"] = []

        # 1. Mark-to-market & exit open virtual positions (stop strictly BEFORE target!)
        still_open = []
        exited_today: set[str] = set()
        for pos in state["openPositions"]:
            q = quote_map.get(pos["symbol"])
            if not q or q["trade"] <= pos.get("lastTrade", 0):
                if in_session and not q:
                    state["skippedSymbols"].append(pos["symbol"])
                still_open.append(pos)
                continue
            px = float(q["price"])
            pos["lastTrade"] = q["trade"]
            # The day's extremes may predate today's entry. Only observed
            # post-entry prices qualify on that day.
            overnight = pos["entryDate"] < today_str
            lo = min(px, float(q.get("low") or px)) if overnight else px
            hi = max(px, float(q.get("high") or px)) if overnight else px
            pos["lastPrice"] = round(px, 2)
            held = _trading_days_held(pos["entryDate"], now.date())
            pos["daysHeld"] = held

            reason = None
            exit_raw = None
            if lo <= pos["stop"]:
                exit_raw, reason = min(px, pos["stop"]) if px < pos["stop"] else pos["stop"], "Stop"
            elif hi >= pos["target"]:
                exit_raw, reason = pos["target"], "Target"
            elif held >= MAX_HOLD_DAYS:
                exit_raw, reason = px, f"Max hold ({MAX_HOLD_DAYS}d)"

            if reason and exit_raw is not None:
                exit_px = exit_raw * (1 - slip)
                sell_fee = sp.estimate_cnc_leg(pos["qty"] * exit_px, is_sell=True)["withBrokerage"]
                rt_fees = round(pos["buyFee"] + sell_fee, 2)
                proceeds = pos["qty"] * exit_px - sell_fee
                pnl = round(pos["qty"] * (exit_px - pos["entry"]) - rt_fees, 2)
                state["cash"] = round(state["cash"] + proceeds, 2)
                state["totalFees"] = round(state["totalFees"] + sell_fee, 2)
                closed = {
                    **pos,
                    "exitDate": today_str,
                    "exitAt": now.isoformat(),
                    "exit": round(exit_px, 2),
                    "reason": reason,
                    "fees": rt_fees,
                    "pnl": pnl,
                    "netPct": round(100.0 * pnl / max(1.0, pos["outlay"]), 2),
                }
                state["closedTrades"].append(closed)
                exited_today.add(pos["symbol"])
                _log(state, f"EXIT {pos['symbol']} ({reason}) @ ₹{exit_px:.2f} · net ₹{pnl:+.2f}")
            else:
                still_open.append(pos)
        state["openPositions"] = still_open

        # 2. Evaluate new virtual entries ONCE per trading session (09:20–15:15 IST)
        can_enter_now = (
            allow_entries
            and in_session
            and 560 <= mins <= 915
            and state.get("lastEntryDay") != today_str
            and len(state["openPositions"]) < MAX_SLOTS
            and quote_map
        )
        if can_enter_now:
            if nifty_ok is False:
                state["lastEntryDay"] = today_str
                _log(state, f"SKIP new entries — NIFTY 50 below EMA50 ({nifty_msg}). Staying in cash.")
            elif nifty_ok is True:
                _, files = ql._latest_cache_dir()
                # A handful of opened stock pages must not define the auto universe.
                liquid=[sym for sym,q in quote_map.items() if q.get("series")=="EQ"
                        and (q.get("volume") or 0)*(q.get("average") or q.get("price") or 0)>=30000000]
                if len(liquid)>=50 and upstox.env_token():
                    ready=sp.enricher.ensure_started(upstox.env_token(),today_str,liquid)
                    if ready["enriched"]<len(liquid)*.8:
                        state["evaluationStatus"]="Waiting for broad stock history coverage"
                        files=[]
                expected = previous_session(now)
                usable_history = 0
                open_syms = {p["symbol"] for p in state["openPositions"]} | exited_today
                candidates = []
                for path in files:
                    sym = path.stem
                    if sym in open_syms:
                        continue
                    q = quote_map.get(sym)
                    if not q or q.get("series") != "EQ" or not q.get("price"):
                        continue
                    bars = [b for b in ql._load_bars_file(path) if b["time"][:10]<=expected]
                    if not bars or bars[-1]["time"][:10]!=expected:
                        continue
                    usable_history += 1
                    if len(bars) < 70 or ql._has_large_jump(bars, start=max(0, len(bars) - 65)):
                        continue
                    closes = [b["close"] for b in bars]
                    vols = [b["volume"] for b in bars]
                    ema20s = sp._ema_series(closes, 20)
                    ema50s = sp._ema_series(closes, 50)
                    rsis = sp._wilder_rsi_series(closes, 14)
                    atrs = sp._wilder_atr_series(bars, 14)
                    idx = len(bars) - 1
                    sc = ql._momentum_signal_score(idx, closes, vols, ema20s, ema50s, rsis, bars, MAX_HOLD_DAYS)
                    atr_val = atrs[idx]
                    if sc is None or not atr_val or atr_val <= 0:
                        continue
                    candidates.append((sc, sym, float(q["price"]), float(atr_val)))

                candidates.sort(key=lambda x: (-x[0], x[1]))
                entered = 0
                for sc, sym, raw_px, atr_val in candidates:
                    if len(state["openPositions"]) >= MAX_SLOTS:
                        break
                    entry_px = raw_px * (1 + slip)
                    stop_dist = atr_val * STOP_MULT
                    if stop_dist <= 0 or entry_px <= stop_dist:
                        continue
                    fixed_est = 65.0
                    usable_risk = max(0.0, state["startingCapital"] * (RISK_PCT / 100.0) - fixed_est)
                    max_risk_qty = int(usable_risk // max(0.01, stop_dist + entry_px * 0.0022))
                    max_alloc_qty = int(
                        max(0.0, state["startingCapital"] * (ALLOC_PCT / 100.0) - fixed_est)
                        // max(0.01, entry_px * 1.0012)
                    )
                    lot = int(quote_map[sym].get("lot") or 1)
                    qty = min(max_risk_qty, max_alloc_qty)//lot*lot
                    if qty <= 0:
                        continue
                    buy_fee = sp.estimate_cnc_leg(qty * entry_px, is_sell=False)["withBrokerage"]
                    outlay = qty * entry_px + buy_fee
                    if outlay > state["cash"]:
                        continue
                    state["cash"] = round(state["cash"] - outlay, 2)
                    state["totalFees"] = round(state["totalFees"] + buy_fee, 2)
                    pos = {
                        "symbol": sym,
                        "entryDate": today_str,
                        "entryAt": now.isoformat(),
                        "version": "momentum-baseline",
                        "lastTrade": now.timestamp(),
                        "entry": round(entry_px, 2),
                        "lastPrice": round(raw_px, 2),
                        "stop": round(entry_px - stop_dist, 2),
                        "target": round(entry_px + 2.0 * stop_dist, 2),
                        "qty": qty,
                        "outlay": round(outlay, 2),
                        "buyFee": round(buy_fee, 2),
                        "score": sc,
                        "daysHeld": 1,
                    }
                    state["openPositions"].append(pos)
                    entered += 1
                    _log(
                        state,
                        f"BUY (paper) {sym} ×{qty} @ ₹{entry_px:.2f} · stop ₹{pos['stop']:.2f} · target ₹{pos['target']:.2f} (score {sc})",
                    )
                if usable_history:
                    state["lastEntryDay"] = today_str
                else:
                    state["evaluationStatus"]="Waiting for completed stock histories"
                if entered == 0 and usable_history:
                    _log(state, "NIFTY > EMA50, no eligible new momentum entries met sizing/cash limits.")

        # 3. Recompute total virtual equity & drawdown
        mtm = sum(p["qty"] * p["lastPrice"] for p in state["openPositions"])
        equity = round(state["cash"] + mtm, 2)
        state["equity"] = equity
        if equity > state["peakEquity"]:
            state["peakEquity"] = equity
        if state["peakEquity"] > 0:
            dd = round(100.0 * (1.0 - equity / state["peakEquity"]), 2)
            state["maxDrawdownPct"] = max(state["maxDrawdownPct"], dd)
        state["netReturnPct"] = round(
            100.0 * (equity / state["startingCapital"] - 1.0), 2
        )
        if in_session and mins>=915 and state.get("lastMarketEvaluation","").startswith(today_str):
            state["sessionMark"] = dict(asof=now.isoformat(),equity=equity,cash=state["cash"],
                unpriced=list(state["skippedSymbols"]),prices={p["symbol"]:p["lastPrice"] for p in state["openPositions"]})
        events = notifications.events(state, previous, now,
            state.get("lastMarketEvaluation", "").startswith(today_str))
        save_state(state)
        for message in events:
            notifications.notify(message)
        return state


class AutoPaperTrader:
    def __init__(self):
        self._stop = threading.Event()
        self.last_error = None
        self.last_success = None
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop, daemon=True, name="paper-forward-trader"
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _loop(self) -> None:
        offline = False
        refresh_after = 0
        while not self._stop.is_set():
            now = datetime.now(IST)
            try:
                if upstox.env_token():
                    if market_check.market_hours(now) and time.monotonic()>=refresh_after:
                        refresh_after=time.monotonic()+600
                        threading.Thread(target=refresh_index,args=(now,),daemon=True).start()
                    state = evaluate_step(now)
                    self.last_success = now.isoformat()
                    self.last_error = None
                    if notifications.enabled() and market_check.market_hours(now):
                        from .upstox_ticks import prices
                        status = prices.read()["state"]
                        if status in ("Reconnecting", "Delayed", "Unconfigured") and not offline:
                            notifications.notify("Market feed interrupted · " + status)
                            offline = True
                        elif status == "Streaming" and offline:
                            notifications.notify("Market feed restored")
                            offline = False
            except Exception as exc:
                self.last_error = type(exc).__name__
                logging.error("Paper evaluation failed (%s)", self.last_error)
            mins = now.hour * 60 + now.minute
            wait_s = 10 if market_check.market_hours(now) else (20 if 545 <= mins <= 935 else 300)
            if 930 <= mins <= 935 and notifications.enabled():
                wait_s = 60
            self._stop.wait(wait_s)


trader = AutoPaperTrader()


class ToggleBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


@router.get("/paper-forward")
def get_paper_forward():
    with _lock:
        state = load_state()
        if not STATE_PATH.exists():
            save_state(state)
        return state


@router.post("/paper-forward/step")
def step_paper_forward():
    return evaluate_step()


@router.post("/paper-forward/toggle")
def toggle_paper_forward(body: ToggleBody):
    with _lock:
        state = load_state()
        state["enabled"] = body.enabled
        _log(state, "Auto paper test RESUMED." if body.enabled else "Auto paper test PAUSED.")
        save_state(state)
        return state
