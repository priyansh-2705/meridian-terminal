"""Empirical intraday remaining-time target & MFE/MAE hit-rate engine.

Combines:
  1. Square-root remaining-time volatility decay (09:15 -> 15:15 IST) using
     cached 14-day Wilder ATR adjusted for already-consumed intraday range.
  2. Real Upstox V3 5-minute historical candles (3 × 30-day chunks, cached once
     per trading day on disk) to compute exact path-dependent target hit rates
     (stop checked strictly BEFORE target!), empirical MFE quantiles (p50/p75/p90),
     and net Expected Value (EV ₹) after real Indian MIS fees + brokerage.

Strictly read-only (zero order placement).
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
import json
import math
import os
from pathlib import Path
from typing import Literal
from urllib.parse import quote as url_quote

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import market_plans, swing_plans as sp, upstox
from .market import IST
from .nse import SYMBOL

router = APIRouter(prefix="/upstox", tags=["Upstox intraday targets"])

CACHE_5M = Path(__file__).resolve().parent.parent / "backups" / "intraday_5m"
OPEN_MINS = 9 * 60 + 15  # 555 (09:15 IST)
EXIT_MINS = 15 * 60 + 15  # 915 (15:15 IST)
SESSION_MINS = EXIT_MINS - OPEN_MINS  # 360 min


class IntradayTargetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    symbol: str = Field(pattern=SYMBOL)
    side: Literal["buy", "sell"] = "buy"
    entry: float = Field(gt=0)
    stop: float = Field(gt=0)
    aggressiveTarget: float = Field(gt=0)
    quantity: int = Field(ge=1, le=10_000_000)
    slippageBps: int = Field(default=10, ge=0, le=200)
    anchorMinute: int | None = Field(default=None, ge=555, le=905)
    lookbackDays: int = Field(default=90, ge=30, le=120)


def remaining_minutes(now: datetime) -> int:
    mins = now.hour * 60 + now.minute
    if mins < OPEN_MINS or mins > EXIT_MINS + 15:
        return SESSION_MINS  # preview mode uses full session
    return max(5, EXIT_MINS - mins)


def time_decay_factor(rem_mins: int) -> float:
    return min(1.0, math.sqrt(max(5, rem_mins) / SESSION_MINS))


def compute_tier_targets(
    entry: float,
    stop: float,
    aggressive: float,
    side: str,
    now: datetime,
    atr_pct: float | None = None,
    atr_used: float | None = None,
    tick: float = 0.05,
) -> dict:
    """Instant remaining-time & volatility-adjusted 3-tier target breakdown."""
    direction = 1 if side == "buy" else -1
    rem = remaining_minutes(now)
    f_time = time_decay_factor(rem)
    stop_dist = abs(entry - stop)
    agg_dist = abs(aggressive - entry)
    tick = tick if tick and tick > 0 else 0.05

    def r_tick(val: float) -> float:
        return round(round(val / tick) * tick, 2)

    # Residual volatility room (penalize when today's range already consumed daily ATR)
    expected_rem_pct = None
    realistic_dist = stop_dist * 1.35 * f_time
    if atr_pct and atr_pct > 0:
        exhaustion = 1.0
        if atr_used is not None and atr_used > 0.6:
            exhaustion = max(0.35, 1.0 - 0.35 * (atr_used - 0.6))
        expected_rem_pct = round(atr_pct * f_time * exhaustion, 2)
        realistic_dist = entry * (expected_rem_pct / 100.0) * 0.70

    # Ensure sensible ordering: conservative < realistic <= aggressive
    cons_dist = max(2 * tick, min(stop_dist * 0.85, realistic_dist * 0.65, agg_dist * 0.55))
    real_dist = max(cons_dist + tick, min(agg_dist, max(stop_dist * 1.0, realistic_dist)))

    cons_px = r_tick(entry + direction * cons_dist)
    real_px = r_tick(entry + direction * real_dist)
    agg_px = r_tick(aggressive)

    agg_move_pct = round(100.0 * agg_dist / entry, 2)
    real_move_pct = round(100.0 * abs(real_px - entry) / entry, 2)
    cons_move_pct = round(100.0 * abs(cons_px - entry) / entry, 2)

    stretch = None
    feasibility = "Unknown"
    if expected_rem_pct and expected_rem_pct > 0:
        stretch = round(agg_move_pct / expected_rem_pct, 2)
        if stretch <= 0.85:
            feasibility = "Realistic"
        elif stretch <= 1.25:
            feasibility = "Stretched"
        else:
            feasibility = "Ambitious"
    elif agg_move_pct >= 3.0 and rem < 270:
        feasibility = "Ambitious"
    elif agg_move_pct >= 2.0 and rem < 180:
        feasibility = "Stretched"
    else:
        feasibility = "Estimate only"

    return dict(
        minutesLeft=rem,
        timeFactor=round(f_time, 3),
        expectedRemPct=expected_rem_pct,
        stretchRatio=stretch,
        feasibility=feasibility,
        conservative=dict(price=cons_px, movePct=cons_move_pct),
        realistic=dict(price=real_px, movePct=real_move_pct),
        aggressive=dict(price=agg_px, movePct=agg_move_pct),
    )


def _fetch_5m_candles(token: str, symbol: str, day_key: str, lookback_days: int) -> list[dict]:
    path = CACHE_5M / day_key / f"{symbol}.json"
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, list) and data:
                return data
        except Exception:
            pass

    key = upstox.lookup(token, symbol)
    encoded = url_quote(key, safe="")
    today = date.today()
    by_ts: dict[str, dict] = {}
    chunks = max(1, min(4, (lookback_days + 29) // 30))
    for i in range(chunks):
        to_d = today - timedelta(days=i * 30)
        from_d = to_d - timedelta(days=29)
        url = f"{upstox.BASE_V3}/historical-candle/{encoded}/minutes/5/{to_d.isoformat()}/{from_d.isoformat()}"
        try:
            raw = (upstox._get_json(url, token, f"5m-{symbol}") or {}).get("candles") or []
        except HTTPException:
            if i == 0:
                raise
            break
        for c in raw:
            if not isinstance(c, list) or len(c) < 6:
                continue
            try:
                o, h, l, cl = float(c[1]), float(c[2]), float(c[3]), float(c[4])
                v = float(c[5] or 0)
            except (TypeError, ValueError):
                continue
            if min(o, h, l, cl) <= 0 or h < l:
                continue
            ts = str(c[0])[:19]
            by_ts[ts] = dict(time=ts, open=o, high=h, low=l, close=cl, volume=v)

    bars = [by_ts[k] for k in sorted(by_ts)]
    if bars:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(bars, separators=(",", ":")), encoding="utf-8")
            os.replace(tmp, path)
        except Exception:
            pass
    return bars


def _quantile(sorted_vals: list[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    pos = max(0.0, min(1.0, q)) * (len(sorted_vals) - 1)
    lo = int(math.floor(pos))
    hi = min(len(sorted_vals) - 1, lo + 1)
    frac = pos - lo
    return sorted_vals[lo] * (1 - frac) + sorted_vals[hi] * frac


def _minute_of_day(ts: str) -> int:
    # ts format: YYYY-MM-DDTHH:MM:SS
    try:
        return int(ts[11:13]) * 60 + int(ts[14:16])
    except Exception:
        return -1


def evaluate_empirical_targets(
    bars: list[dict],
    req: IntradayTargetRequest,
    now: datetime,
) -> dict:
    """Compute real historical 5-min MFE/MAE, hit rates, path EV ₹, and 3 tiered targets."""
    today_str = now.date().isoformat()
    # Group completed sessions only (never include today's incomplete session!)
    sessions: dict[str, list[dict]] = {}
    for b in bars:
        d = str(b["time"])[:10]
        if d >= today_str:
            continue
        sessions.setdefault(d, []).append(b)

    cur_min = req.anchorMinute
    if cur_min is None:
        m = now.hour * 60 + now.minute
        cur_min = m if OPEN_MINS <= m <= EXIT_MINS - 10 else 615  # default 10:15 IST off-hours
    # Snap down to 5-minute bar boundary
    anchor_min = (cur_min // 5) * 5

    direction = 1 if req.side == "buy" else -1
    entry_move_stop_pct = abs(req.entry - req.stop) / req.entry * 100.0
    agg_move_pct = abs(req.aggressiveTarget - req.entry) / req.entry * 100.0
    slip_pct = req.slippageBps / 10000.0

    mfes: list[float] = []
    maes: list[float] = []
    paths: list[tuple[float, list[dict]]] = []

    for day in sorted(sessions):
        day_bars = sessions[day]
        anchor_bar = None
        after_bars = []
        for b in day_bars:
            bm = _minute_of_day(b["time"])
            if bm == anchor_min and anchor_bar is None:
                anchor_bar = b
            elif anchor_min < bm <= EXIT_MINS:
                after_bars.append(b)
        if anchor_bar is None or len(after_bars) < 3:
            continue
        base_px = anchor_bar["close"]
        if base_px <= 0:
            continue
        if direction == 1:
            fav = max((b["high"] / base_px - 1.0) * 100.0 for b in after_bars)
            adv = max((1.0 - b["low"] / base_px) * 100.0 for b in after_bars)
        else:
            fav = max((1.0 - b["low"] / base_px) * 100.0 for b in after_bars)
            adv = max((b["high"] / base_px - 1.0) * 100.0 for b in after_bars)
        mfes.append(max(0.0, fav))
        maes.append(max(0.0, adv))
        paths.append((base_px, after_bars))

    n_sessions = len(paths)
    if n_sessions < 10:
        raise HTTPException(
            422, f"Need at least 10 historical 5-min sessions; got {n_sessions}."
        )

    mfes_sorted = sorted(mfes)
    maes_sorted = sorted(maes)
    p50 = round(_quantile(mfes_sorted, 0.50), 2)
    p75 = round(_quantile(mfes_sorted, 0.75), 2)
    p90 = round(_quantile(mfes_sorted, 0.90), 2)
    mae_p50 = round(_quantile(maes_sorted, 0.50), 2)
    mae_p75 = round(_quantile(maes_sorted, 0.75), 2)

    # Derive data-driven Conservative (p50 MFE) & Realistic (p75 MFE) targets!
    # Guarantee conservative >= 0.35% (covers MIS fees!) and conservative <= realistic <= aggressive
    cons_pct = max(0.35, min(p50, agg_move_pct * 0.65))
    real_pct = max(cons_pct + 0.10, min(p75, agg_move_pct))
    tiers_def = [
        ("Conservative (p50 MFE)", "conservative", cons_pct),
        ("Realistic (p75 MFE)", "realistic", real_pct),
        ("Aggressive (2R plan)", "aggressive", agg_move_pct),
    ]

    tier_results = []
    for label, key, req_pct in tiers_def:
        tgt_px = round(req.entry * (1.0 + direction * req_pct / 100.0), 2)
        raw_hits = sum(1 for m in mfes if m >= req_pct)
        tgt_first = stop_first = time_exit = 0
        pnls: list[float] = []

        for base_px, after_bars in paths:
            p_tgt = base_px * (1.0 + direction * req_pct / 100.0)
            p_stp = base_px * (1.0 - direction * entry_move_stop_pct / 100.0)
            outcome = "time"
            exit_rel_pct = (after_bars[-1]["close"] / base_px - 1.0) * direction
            for b in after_bars:
                hit_stop = (b["low"] <= p_stp) if direction == 1 else (b["high"] >= p_stp)
                hit_tgt = (b["high"] >= p_tgt) if direction == 1 else (b["low"] <= p_tgt)
                if hit_stop:  # strictly conservative: stop BEFORE target!
                    outcome = "stop"
                    exit_rel_pct = -entry_move_stop_pct / 100.0
                    break
                if hit_tgt:
                    outcome = "target"
                    exit_rel_pct = req_pct / 100.0
                    break
            if outcome == "target":
                tgt_first += 1
            elif outcome == "stop":
                stop_first += 1
            else:
                time_exit += 1
            # Map realized % return onto user's actual position value after MIS fees & slippage
            sim_exit = req.entry * (1.0 + direction * (exit_rel_pct - slip_pct))
            fees = market_plans.estimate_mis_charges(
                req.entry, sim_exit, req.quantity, req.side
            )["withBrokerage"]
            gross = direction * (sim_exit - req.entry) * req.quantity
            pnls.append(gross - fees)

        ev_rs = round(sum(pnls) / len(pnls), 2)
        fees_tgt = market_plans.estimate_mis_charges(
            req.entry, tgt_px, req.quantity, req.side
        )["withBrokerage"]
        fees_stp = market_plans.estimate_mis_charges(
            req.entry, req.stop, req.quantity, req.side
        )["withBrokerage"]
        net_win = direction * (tgt_px - req.entry) * req.quantity - fees_tgt
        net_loss = abs(req.entry - req.stop) * req.quantity + fees_stp
        net_rr = round(net_win / net_loss, 2) if net_loss > 0 and net_win > 0 else 0.0
        tier_results.append(
            dict(
                key=key,
                label=label,
                targetPrice=tgt_px,
                requiredMovePct=round(req_pct, 2),
                rawHitRatePct=round(100.0 * raw_hits / n_sessions, 1),
                targetFirstPct=round(100.0 * tgt_first / n_sessions, 1),
                stopFirstPct=round(100.0 * stop_first / n_sessions, 1),
                timeExitPct=round(100.0 * time_exit / n_sessions, 1),
                netRR=net_rr,
                expectedValueRs=ev_rs,
                feesEstimateRs=fees_tgt,
            )
        )

    best_tier = max(tier_results, key=lambda x: x["expectedValueRs"])
    agg_row = tier_results[-1]
    if best_tier["expectedValueRs"] > 25:
        verdict = f"Best historical tier: {best_tier['label']} (EV ₹{best_tier['expectedValueRs']:+.0f}/trade)."
    elif best_tier["expectedValueRs"] >= -25:
        verdict = f"Near breakeven historically (best EV ₹{best_tier['expectedValueRs']:+.0f}/trade after MIS fees)."
    else:
        verdict = f"Negative historical EV across all 3 tiers (best ₹{best_tier['expectedValueRs']:+.0f}/trade). Consider skipping."

    return dict(
        symbol=req.symbol,
        side=req.side,
        entry=req.entry,
        stop=req.stop,
        quantity=req.quantity,
        anchorTimeIST=f"{anchor_min // 60:02d}:{anchor_min % 60:02d}",
        exitTimeIST="15:15",
        sessionsTested=n_sessions,
        dateFrom=min(sessions),
        dateTo=max(sessions),
        mfeQuantilesPct=dict(p50=p50, p75=p75, p90=p90),
        maeQuantilesPct=dict(p50=mae_p50, p75=mae_p75),
        aggressiveRawHitPct=agg_row["rawHitRatePct"],
        tiers=tier_results,
        verdict=verdict,
        source="Upstox Historical V3 (5-min candles)",
        disclosure="Historical intraday movement frequency from anchor time to 15:15 IST (stop checked before target). Not a probability forecast or guarantee of future results.",
    )


@router.post("/intraday-targets")
def intraday_targets(req: IntradayTargetRequest):
    token = upstox.env_token()
    if not token:
        raise HTTPException(401, "Upstox Analytics Token is required.")
    now = datetime.now(IST)
    day_key = now.date().isoformat()
    bars = _fetch_5m_candles(token, req.symbol, day_key, req.lookbackDays)
    return evaluate_empirical_targets(bars, req, now)
