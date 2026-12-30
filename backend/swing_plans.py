"""Full-universe duration-bracket CNC swing planner.

Uses the verified Upstox ~3,258-stock NSE cash snapshot for instant Stage-1
screening, then enriches liquid EQ candidates with real Upstox V3 daily candles
(cached on disk once per trading date) for horizon-scaled ATR stops/targets,
Indian delivery (CNC) charge estimates, target-feasibility checks, separate
breakout/pullback entry scenarios, and strictly causal backtesting.

Strictly long-only and read-only (zero order placement).
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime
from decimal import Decimal, ROUND_FLOOR
import json
import math
import os
from pathlib import Path
import threading
import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import market_check, market_plans, upstox, room
from .market import IST
from .nse import SYMBOL

router = APIRouter(prefix="/upstox", tags=["Upstox swing plans"])

CACHE_ROOT = Path(__file__).resolve().parent.parent / "backups" / "daily_candles"

PRESETS = {
    "short": (2, 5, "Short swing (2–5d)", 1.2, 30_000_000),
    "swing": (5, 15, "Standard swing (1–3 wks)", 2.0, 30_000_000),
    "medium": (20, 45, "Medium positional (1–2 mo)", 3.0, 10_000_000),
    "long": (45, 120, "Positional (2–6 mo)", 4.5, 10_000_000),
}


class SwingBudget(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    bracket: Literal["short", "swing", "medium", "long", "custom"] = "swing"
    minDays: int = Field(default=5, ge=1, le=120)
    maxDays: int = Field(default=15, ge=1, le=180)
    capital: int = Field(default=100000, ge=1, le=1_000_000_000)
    risk: float = Field(default=1.0, gt=0, le=5)
    allocation: float = Field(default=15.0, gt=0, le=100)
    slippageBps: int = Field(default=10, ge=0, le=200)
    symbol: str | None = Field(default=None, pattern=SYMBOL)

    @model_validator(mode="after")
    def sync_bracket(self):
        if self.bracket != "custom":
            lo, hi, _, _, _ = PRESETS[self.bracket]
            self.minDays = lo
            self.maxDays = hi
        elif self.maxDays < self.minDays:
            raise ValueError("maxDays must be greater than or equal to minDays.")
        return self

    def limit_paise(self, pct: float) -> int:
        return int(
            (Decimal(self.capital) * Decimal(str(pct))).to_integral_value(
                rounding=ROUND_FLOOR
            )
        )


def bracket_params(cfg: SwingBudget) -> tuple[int, int, str, float, int]:
    if cfg.bracket != "custom":
        return PRESETS[cfg.bracket]
    mid = (cfg.minDays + cfg.maxDays) / 2.0
    mult = round(max(1.0, min(5.0, 0.63 * math.sqrt(mid))), 2)
    min_turn = 30_000_000 if cfg.maxDays <= 15 else 10_000_000
    return (
        cfg.minDays,
        cfg.maxDays,
        f"Custom ({cfg.minDays}–{cfg.maxDays}d)",
        mult,
        min_turn,
    )


def estimate_cnc_leg(value: float, is_sell: bool) -> dict:
    """Single-leg Indian equity delivery (CNC) charge breakdown."""
    if value <= 0:
        return dict(statutory=0.0, withBrokerage=0.0, dp=0.0)
    stt = value * 0.001  # 0.1% on buy AND sell for delivery
    stamp = value * 0.00015 if not is_sell else 0.0
    exchange = value * 0.0000297
    sebi = value * 0.000001
    dp = 23.60 if is_sell else 0.0  # ₹20 + 18% GST Upstox sell-side DP charge
    brokerage = 20.0
    gst_stat = (exchange + sebi) * 0.18
    gst_all = (brokerage + exchange + sebi) * 0.18
    return dict(
        statutory=stt + stamp + exchange + sebi + gst_stat + dp,
        withBrokerage=stt + stamp + exchange + sebi + brokerage + gst_all + dp,
        dp=dp,
    )


def estimate_cnc_charges(entry: float, exit_price: float, qty: int) -> dict:
    """Deterministic round-trip Indian equity delivery (CNC) charges."""
    if qty <= 0 or entry <= 0 or exit_price <= 0:
        return dict(statutory=0.0, withBrokerage=0.0, dp=0.0, breakevenBps=0.0)
    buy_leg = estimate_cnc_leg(entry * qty, is_sell=False)
    sell_leg = estimate_cnc_leg(exit_price * qty, is_sell=True)
    statutory = round(buy_leg["statutory"] + sell_leg["statutory"], 2)
    with_brok = round(buy_leg["withBrokerage"] + sell_leg["withBrokerage"], 2)
    buy_val = entry * qty
    bps = round(10000 * with_brok / buy_val, 1) if buy_val > 0 else 0.0
    return dict(
        statutory=statutory,
        withBrokerage=with_brok,
        dp=23.60,
        breakevenBps=bps,
    )


def _sanitize_bars(bars: list[dict]) -> list[dict]:
    """Deduplicate by date, sort ascending, and reject OHLC-corrupt bars."""
    by_day: dict[str, dict] = {}
    for b in bars:
        try:
            d = str(b["time"])[:10]
            o, h, l, c = float(b["open"]), float(b["high"]), float(b["low"]), float(b["close"])
            v = float(b.get("volume", 0) or 0)
        except (KeyError, TypeError, ValueError):
            continue
        if not all(map(math.isfinite,(o,h,l,c,v))) or min(o,h,l,c)<=0 or h<l or v<0:
            continue
        if h < max(o, c) * 0.999 or l > min(o, c) * 1.001:
            continue
        by_day[d] = dict(time=str(b["time"]), open=o, high=h, low=l, close=c, volume=v)
    return [by_day[d] for d in sorted(by_day)]


def _ema_series(values: list[float], period: int) -> list[float]:
    if not values:
        return []
    alpha = 2.0 / (period + 1)
    out = [values[0]]
    for v in values[1:]:
        out.append(out[-1] + alpha * (v - out[-1]))
    return out


def _wilder_rsi_series(closes: list[float], period: int = 14) -> list[float | None]:
    n = len(closes)
    out: list[float | None] = [None] * n
    if n <= period:
        return out
    gains = [max(0.0, closes[i] - closes[i - 1]) for i in range(1, n)]
    losses = [max(0.0, closes[i - 1] - closes[i]) for i in range(1, n)]
    avg_g = sum(gains[:period]) / period
    avg_l = sum(losses[:period]) / period
    out[period] = 50.0 if avg_g + avg_l == 0 else round(100.0 * avg_g / (avg_g + avg_l), 2)
    for i in range(period + 1, n):
        avg_g += (gains[i - 1] - avg_g) / period
        avg_l += (losses[i - 1] - avg_l) / period
        out[i] = 50.0 if avg_g + avg_l == 0 else round(100.0 * avg_g / (avg_g + avg_l), 2)
    return out


def _wilder_atr_series(bars: list[dict], period: int = 14) -> list[float | None]:
    n = len(bars)
    out: list[float | None] = [None] * n
    if n <= period:
        return out
    trs = [
        max(
            bars[i]["high"] - bars[i]["low"],
            abs(bars[i]["high"] - bars[i - 1]["close"]),
            abs(bars[i]["low"] - bars[i - 1]["close"]),
        )
        for i in range(1, n)
    ]
    avg = sum(trs[:period]) / period
    out[period] = avg
    for i in range(period + 1, n):
        avg += (trs[i - 1] - avg) / period
        out[i] = avg
    return out


def _cache_file(symbol: str, day_key: str) -> Path:
    return CACHE_ROOT / day_key / f"{symbol}.json"


def _read_cached_bars(symbol: str, day_key: str) -> list[dict] | None:
    path = _cache_file(symbol, day_key)
    try:
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, list) and data:
                return data
    except Exception:
        pass
    return None


def _write_cached_bars(symbol: str, day_key: str, bars: list[dict]) -> None:
    path = _cache_file(symbol, day_key)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(bars, separators=(",", ":")), encoding="utf-8")
        os.replace(tmp, path)
    except Exception:
        pass


def fetch_daily_bars(token: str, symbol: str, day_key: str) -> list[dict]:
    cached = _read_cached_bars(symbol, day_key)
    if cached is not None:
        return cached
    hist = upstox.history_for(token, symbol, unit="days", interval=1, months=12)
    bars = _sanitize_bars(hist.get("bars") or [])
    if bars:
        _write_cached_bars(symbol, day_key, bars)
    return bars


def compute_swing_metrics(
    bars: list[dict],
    live_price: float | None,
    live_vol: float | None,
    live_high: float | None,
    live_low: float | None,
    today_str: str,
    now: datetime | None = None,
) -> dict | None:
    clean = _sanitize_bars(bars)
    completed = [b for b in clean if str(b["time"])[:10] < today_str]
    if len(completed) < 30:
        return None

    closes = [b["close"] for b in completed]
    vols = [b["volume"] for b in completed]
    last_close = closes[-1]
    last_day = str(completed[-1]["time"])[:10]
    ref_price = float(live_price) if live_price and live_price > 0 else last_close

    ema20 = _ema_series(closes, 20)[-1]
    ema50 = _ema_series(closes, 50)[-1] if len(closes) >= 50 else None
    ema200 = _ema_series(closes, 200)[-1] if len(closes) >= 200 else None
    rsi14 = _wilder_rsi_series(closes, 14)[-1]
    atr14 = _wilder_atr_series(completed, 14)[-1]
    if atr14 is None or atr14 <= 0:
        return None

    # Strictly exclude the evaluated session from the 20-day baseline!
    prior_vols = vols[-21:-1] if len(vols) >= 21 else vols[:-1]
    avg_vol20 = sum(prior_vols) / len(prior_vols) if prior_vols else 0.0

    # Pace-adjust ONLY when market is currently open AND live_vol belongs to a new session
    rvol20 = None
    in_live_session = bool(
        now is not None and market_check.market_hours(now) and last_day < now.date().isoformat()
    )
    if avg_vol20 > 0:
        if in_live_session and live_vol and live_vol > 0 and now is not None:
            elapsed = max(5.0, (now.hour * 60 + now.minute) - 555.0)
            pace = min(1.0, elapsed / 375.0)
            rvol20 = round((float(live_vol) / pace) / avg_vol20, 2)
        elif live_vol and live_vol > 0:
            # Off-hours: live_vol is either the latest completed session or newer
            rvol20 = round(float(live_vol) / avg_vol20, 2)
        elif vols[-1] > 0:
            rvol20 = round(vols[-1] / avg_vol20, 2)

    high20 = max(b["high"] for b in completed[-20:])
    low20 = min(b["low"] for b in completed[-20:])
    high60 = max(b["high"] for b in completed[-min(60, len(completed)) :])
    low60 = min(b["low"] for b in completed[-min(60, len(completed)) :])
    high250 = max(b["high"] for b in completed[-min(250, len(completed)) :])
    low250 = min(b["low"] for b in completed[-min(250, len(completed)) :])

    def ret_over(n: int) -> float | None:
        if len(closes) <= n or closes[-1 - n] <= 0:
            return None
        return round(100.0 * (ref_price / closes[-1 - n] - 1.0), 2)

    recent = completed[-min(60, len(completed)) :]
    jump_date = None
    for i in range(1, len(recent)):
        prev_c, cur_c = recent[i - 1]["close"], recent[i]["close"]
        if prev_c > 0 and abs(cur_c / prev_c - 1.0) > 0.22:
            jump_date = str(recent[i]["time"])[:10]

    atr_used = None
    if live_high and live_low and live_high >= live_low:
        atr_used = round((live_high - live_low) / atr14, 2)

    return dict(
        sessions=len(completed),
        asof=last_day,
        lastClose=round(last_close, 2),
        ema20=round(ema20, 2),
        ema50=round(ema50, 2) if ema50 is not None else None,
        ema200=round(ema200, 2) if ema200 is not None else None,
        rsi14=rsi14,
        atr14=round(atr14, 2),
        atrPct=round(100.0 * atr14 / ref_price, 2) if ref_price > 0 else None,
        atrUsed=atr_used,
        avgVol20=round(avg_vol20),
        rvol20=rvol20,
        high20=round(high20, 2),
        low20=round(low20, 2),
        high60=round(high60, 2),
        low60=round(low60, 2),
        high250=round(high250, 2),
        low250=round(low250, 2),
        distHigh20Pct=round(100.0 * (ref_price / high20 - 1.0), 2) if high20 > 0 else None,
        distHigh250Pct=round(100.0 * (ref_price / high250 - 1.0), 2) if high250 > 0 else None,
        ret5=ret_over(5),
        ret20=ret_over(20),
        ret60=ret_over(60),
        jumpDate=jump_date,
    )


def _round_tick_up(paise: int, tick: int) -> int:
    return ((paise + tick - 1) // tick) * tick


def _round_tick_down(paise: int, tick: int) -> int:
    return (paise // tick) * tick


def score_swing_candidate(
    price: float,
    metrics: dict,
    cfg: SwingBudget,
    stop_mult: float,
    tick_paise: int | None,
    lot: int | None,
    regime: str,
) -> tuple[float, str, list[str], list[str], dict | None]:
    """Calibrated long-only CNC setup score (0–100, NOT probability of profit).

    Positive factors sum to at most 90; a +10 clean-confirmation bonus applies
    only when there are zero warnings. Real penalties apply directly AND
    warning caps prevent a warning-flagged stock from displaying 100/100.
    """
    score = 35.0
    evidence: list[str] = []
    warnings: list[str] = []

    ema20, ema50, ema200 = metrics["ema20"], metrics["ema50"], metrics["ema200"]
    rsi = metrics["rsi14"]
    atr = metrics["atr14"]
    rvol = metrics["rvol20"]
    ret5, ret20, ret60 = metrics["ret5"], metrics["ret20"], metrics["ret60"]

    # Trend structure (max +22 short / +25 long)
    if price >= ema20:
        pts = 12 if cfg.maxDays <= 15 else 8
        score += pts
        evidence.append(f"Above EMA20 (+{pts})")
    else:
        score -= 12
        warnings.append("Below 20-day EMA")

    if ema50 is not None:
        if ema20 >= ema50 and price >= ema50:
            pts = 10 if cfg.maxDays <= 15 else 12
            score += pts
            evidence.append(f"Bullish EMA20/50 stack (+{pts})")
        elif price < ema50:
            score -= 10
            warnings.append("Below 50-day EMA")

    if cfg.maxDays >= 45 and ema200 is not None:
        if price >= ema200:
            score += 8
            evidence.append("Above EMA200 (+8)")
        else:
            score -= 14
            warnings.append("Below 200-day EMA")

    # Horizon-matched momentum (max +9)
    if cfg.maxDays <= 5:
        if ret5 is not None and 0.5 <= ret5 <= 12:
            score += 9
            evidence.append(f"5d momentum {ret5:+.1f}% (+9)")
        elif ret5 is not None and ret5 > 15:
            score -= 8
            warnings.append(f"Extended 5d jump ({ret5:+.1f}%)")
    elif cfg.maxDays <= 20:
        if ret20 is not None and ret20 > 2:
            score += 9
            evidence.append(f"20d trend {ret20:+.1f}% (+9)")
        elif ret20 is not None and ret20 < -5:
            score -= 9
            warnings.append(f"Weak 20d return ({ret20:+.1f}%)")
    else:
        if ret60 is not None and ret60 > 5:
            score += 9
            evidence.append(f"60d trend {ret60:+.1f}% (+9)")
        elif ret60 is not None and ret60 < -10:
            score -= 10
            warnings.append(f"Weak 60d return ({ret60:+.1f}%)")

    # RSI structure (max +8)
    if rsi is not None:
        if 48 <= rsi <= 68:
            score += 8
            evidence.append(f"RSI {rsi:.1f} constructive (+8)")
        elif rsi >= 75:
            score -= 12
            warnings.append(f"RSI overbought ({rsi:.1f})")
        elif rsi < 38:
            score -= 9
            warnings.append(f"RSI weak ({rsi:.1f})")

    # Prior-20d-excluding-today volume confirmation (max +8)
    if rvol is not None and rvol >= 1.5:
        score += 8
        evidence.append(f"RVOL {rvol:.2f}× confirms (+8)")
    elif rvol is not None and rvol >= 1.2:
        score += 5
        evidence.append(f"RVOL {rvol:.2f}× above avg (+5)")
    elif rvol is not None and rvol < 0.7:
        score -= 5
        warnings.append(f"Light volume ({rvol:.2f}× avg)")

    # Resistance proximity: real penalty for buying right underneath 20d or 52w high!
    high20 = metrics["high20"]
    high250 = metrics.get("high250") or high20
    dist_h20 = 100.0 * (price / high20 - 1.0) if high20 > 0 else 0.0
    dist_h250 = 100.0 * (price / high250 - 1.0) if high250 > 0 else 0.0
    if price > high250:
        score += 6
        evidence.append("Fresh 52w high breakout (+6)")
    elif -4.0 <= dist_h250 <= 0.0:
        score -= 10
        warnings.append(f"Near 52w high resistance ({dist_h250:.1f}%)")
    elif price > high20:
        score += 4
        evidence.append("Above 20d high (+4)")
    elif -3.0 <= dist_h20 <= -0.2:
        score -= 6
        warnings.append(f"Near 20d resistance ({dist_h20:.1f}%)")

    if metrics["jumpDate"]:
        score -= 12
        warnings.append(f"Large jump on {metrics['jumpDate']} (check split/bonus)")
    if metrics["atrUsed"] is not None and metrics["atrUsed"] > 1.8:
        score -= 6
        warnings.append(f"Today used {metrics['atrUsed']}× daily ATR")

    if regime == "Risk-on":
        score += 4
    elif regime == "Risk-off":
        score -= 8
        warnings.append("Risk-off market breadth")

    # Separate Breakout vs Pullback entry plans (exact integer paise)
    tick = int(tick_paise) if tick_paise and tick_paise >= 1 else 5
    lot_sz = int(lot) if lot and lot >= 1 else 1
    entry_p = _round_tick_up(int(round(price * 100)), tick)
    stop_dist = max(2 * tick, int(round((atr * stop_mult * 100) / tick)) * tick)
    stop_p = entry_p - stop_dist
    target_dist = int(math.ceil((2 * stop_dist) / tick)) * tick
    target_p = entry_p + target_dist

    breakout_level = max(high20, high250) if -4.0 <= dist_h250 <= 0.0 else high20
    breakout_trigger = _round_tick_up(int(round(breakout_level * 100)) + tick, tick) / 100
    pullback_lo = max(tick, _round_tick_down(int(round((ema20 - 0.3 * atr) * 100)), tick)) / 100
    pullback_hi = max(tick, _round_tick_up(int(round((ema20 + 0.3 * atr) * 100)), tick)) / 100

    # Target feasibility check vs horizon-scaled 1-sigma volatility move
    target_move_pct = 100.0 * (target_p / entry_p - 1.0) if entry_p > 0 else 0.0
    expected_move_pct = (metrics["atrPct"] or 0.0) * math.sqrt(max(1, cfg.maxDays))
    target_feasible = True
    if expected_move_pct > 0 and target_move_pct > 1.5 * expected_move_pct:
        target_feasible = False
        score -= 5
        warnings.append(
            f"Ambitious target ({target_move_pct:.1f}% vs ~{expected_move_pct:.1f}% {cfg.maxDays}d ATR range)"
        )

    plan = None
    if stop_p > 0:
        # Fee-aware sizing so actual modelled loss does NOT exceed user's risk budget!
        risk_budget_rs = cfg.limit_paise(cfg.risk) / 100.0
        alloc_budget_rs = cfg.limit_paise(cfg.allocation) / 100.0
        entry_rs = entry_p / 100.0
        stop_rs = stop_p / 100.0
        target_rs = target_p / 100.0
        slip_rs = entry_rs * (cfg.slippageBps / 10000.0)
        # Approximate variable CNC fee rate per rupee (0.1% STT × 2 + stamp + txn + SEBI)
        var_fee_per_share = (entry_rs + stop_rs) * 0.00112
        fixed_fees_rs = 23.60 + 40.0 * 1.18  # DP + max round-trip discount brokerage + GST
        usable_risk_rs = max(0.0, risk_budget_rs - fixed_fees_rs)
        max_by_risk = int(usable_risk_rs // max(0.01, (entry_rs - stop_rs) + slip_rs + var_fee_per_share))
        max_by_alloc = int(max(0.0, alloc_budget_rs - fixed_fees_rs) // max(0.01, entry_rs * 1.0012))
        max_by_liq = max(0, int(metrics["avgVol20"] * 0.005))
        qty = (min(max_by_risk, max_by_alloc, max_by_liq) // lot_sz) * lot_sz
        if qty > 0:
            est = estimate_cnc_charges(entry_rs, target_rs, qty)
            est_stop = estimate_cnc_charges(entry_rs, stop_rs, qty)
            gross_gain = qty * (target_rs - entry_rs)
            net_gain = round(gross_gain - est["withBrokerage"], 2)
            loss_est = round(qty * (entry_rs - stop_rs + slip_rs) + est_stop["withBrokerage"], 2)
            net_rr = round(net_gain / loss_est, 2) if loss_est > 0 and net_gain > 0 else 0.0
            breakeven_wr = round(100.0 / (1.0 + net_rr), 1) if net_rr > 0 else None
            if est["withBrokerage"] > 0.35 * max(1.0, gross_gain):
                score -= 5
                warnings.append(
                    f"High CNC fee drag (₹{est['withBrokerage']:.0f} vs ₹{gross_gain:.0f} gross)"
                )
            plan = dict(
                side="buy",
                entry=entry_rs,
                stop=stop_rs,
                target=target_rs,
                quantity=qty,
                value=round(qty * entry_rs, 2),
                loss=loss_est,
                gain=net_gain,
                grossGain=round(gross_gain, 2),
                netRR=net_rr,
                breakevenWinRatePct=breakeven_wr,
                targetMovePct=round(target_move_pct, 2),
                expectedMovePct=round(expected_move_pct, 2),
                targetFeasible=target_feasible,
                breakoutTrigger=breakout_trigger,
                pullbackLow=round(pullback_lo, 2),
                pullbackHigh=round(pullback_hi, 2),
                estCharges=est,
                stopAtrMult=stop_mult,
                minDays=cfg.minDays,
                maxDays=cfg.maxDays,
            )

    # Clean-confirmation bonus ONLY when zero warnings; hard caps when warnings exist!
    if not warnings:
        score += 10.0
    score = max(0.0, min(100.0, score))
    if len(warnings) >= 3:
        score = min(score, 54.0)
    elif len(warnings) == 2:
        score = min(score, 69.0)
    elif len(warnings) == 1:
        score = min(score, 84.0)
    score = round(score, 1)

    if len(warnings) >= 3 or score < 55:
        conviction = "Low"
    elif score >= 76 and not warnings:
        conviction = "High"
    else:
        conviction = "Moderate"
    return score, conviction, evidence, warnings, plan


def screened_candidate(price, metrics, cfg, stop_mult, quote, regime, bars):
    """Only promote candidates after repricing both sides with completed history."""
    tick = quote.get("tickPaise")
    sc, conv, evidence, warnings, plan = score_swing_candidate(
        price, metrics, cfg, stop_mult, tick, quote.get("lot"), regime)
    def skip(reason):
        return sc, "Low", evidence, warnings+[reason], None
    if quote.get("series")!="EQ" or price<20 or abs(quote.get("pct") or 0)>=12 or quote.get("pct") is None:
        return skip("Outside liquid EQ price or move limits")
    if (quote.get("volume") or 0)*(quote.get("average") or price)<bracket_params(cfg)[4]:
        return skip("Insufficient turnover")
    if not plan or not tick or not quote.get("lot"):
        return skip("Insufficient budget, liquidity or instrument details")
    if metrics["jumpDate"]:
        return skip("Possible corporate action in recent history")
    if conv=="Low" or sc<60 or regime=="Risk-off" or price<metrics["ema20"]:
        return skip("Weak trend, breadth or score")
    prior = [b for b in _sanitize_bars(bars) if b["time"][:10]<=metrics["asof"]]
    entry, stop, qty = plan["entry"], plan["stop"], plan["quantity"]
    limit=room.swing_target(prior,entry,entry-stop,cfg.maxDays,metrics["atr14"],int(tick))
    if not limit:
        return skip("No room below resistance")
    target, basis = limit
    fees=estimate_cnc_charges(entry,target,qty)
    gain=round(qty*(target-entry-target*cfg.slippageBps/10000)-fees["withBrokerage"],2)
    loss=plan["loss"]
    if loss>cfg.limit_paise(cfg.risk)/100 or gain<room.SWING_RR*loss:
        return skip("Insufficient upside after costs (minimum 1.25 per unit risk)")
    plan.update(target=target,targetBasis=basis,version=room.VERSION,gain=gain,
                grossGain=round(qty*(target-entry),2),netRR=round(gain/loss,2),
                breakevenWinRatePct=round(100*loss/(gain+loss),1),estCharges=fees,
                targetMovePct=round(100*(target/entry-1),2),targetFeasible=True)
    evidence.append("Target limited by "+basis.lower())
    return round(.9*sc+5*min(2,gain/loss),2), conv, evidence, warnings, plan


def swing_exit(bars, entry, distance, days, atr, qty, slip, tick=1, rr=room.SWING_RR, ceiling=None):
    limit = room.swing_target(bars,entry,distance,days,atr,tick)
    if not limit or qty<=0:
        return None
    target = limit[0]
    if ceiling is not None:
        target = min(target,room.inward(ceiling,tick))
    win = qty*(target*(1-slip)-entry)-estimate_cnc_charges(entry,target,qty)["withBrokerage"]
    loss = qty*(distance+entry*slip)+estimate_cnc_charges(entry,entry-distance,qty)["withBrokerage"]
    return target if win>=rr*loss and win>0 else None


def run_swing_backtest(
    bars: list[dict],
    cfg: SwingBudget,
    stop_mult: float,
) -> dict:
    """Strictly causal long-only daily backtest (no same-day re-entry, exact leg fees)."""
    clean = _sanitize_bars(bars)
    min_need = max(65, cfg.maxDays + 25)
    if len(clean) < min_need:
        raise HTTPException(
            422,
            f"Need at least {min_need} daily sessions for this duration bracket; got {len(clean)}.",
        )
    closes = [b["close"] for b in clean]
    ema20s = _ema_series(closes, 20)
    ema50s = _ema_series(closes, 50)
    rsis = _wilder_rsi_series(closes, 14)
    atrs = _wilder_atr_series(clean, 14)
    slip = cfg.slippageBps / 10000.0
    cash = float(cfg.capital)
    peak = cash
    max_dd = 0.0
    total_fees = 0.0
    gap_stops = 0
    pos = None
    trades: list[dict] = []
    warnings: list[str] = []
    split_idx = 55 + int((len(clean) - 55) * 0.6)
    oos_trades: list[dict] = []

    # Detect unadjusted corporate action jumps (>22%) inside the test window
    for i in range(55, len(clean)):
        if clean[i - 1]["close"] > 0 and abs(clean[i]["close"] / clean[i - 1]["close"] - 1.0) > 0.22:
            warnings.append(
                f"Possible unadjusted corporate action jump on {str(clean[i]['time'])[:10]}."
            )
            break

    for i in range(55, len(clean)):
        was_flat = pos is None
        prev_idx = i - 1
        b = clean[i]

        # 1. Manage existing position (stop checked strictly BEFORE target!)
        if pos is not None:
            reason = None
            exit_raw = None
            held = i - pos["entryIdx"] + 1
            if b["open"] <= pos["stop"]:
                exit_raw, reason = b["open"], "Gap stop"
                gap_stops += 1
            elif b["open"] >= pos["target"]:
                exit_raw, reason = pos["target"], "Gap target"
            elif b["low"] <= pos["stop"]:
                exit_raw, reason = pos["stop"], "Stop"
            elif b["high"] >= pos["target"]:
                exit_raw, reason = pos["target"], "Target"
            elif held >= cfg.maxDays:
                exit_raw, reason = b["close"], f"Max hold ({cfg.maxDays}d)"
            elif i == len(clean) - 1:
                exit_raw, reason = b["close"], "Test end"
            if reason and exit_raw is not None:
                exit_px = exit_raw * (1 - slip)
                sell_fee = estimate_cnc_leg(pos["qty"] * exit_px, is_sell=True)["withBrokerage"]
                cash += pos["qty"] * exit_px - sell_fee
                round_trip_fees = pos["buyFee"] + sell_fee
                total_fees += sell_fee
                pnl = pos["qty"] * (exit_px - pos["entry"]) - round_trip_fees
                tr = dict(
                    signalDate=pos["signalDate"],
                    entryDate=pos["entryDate"],
                    exitDate=str(b["time"])[:10],
                    entry=round(pos["entry"], 2),
                    exit=round(exit_px, 2),
                    qty=pos["qty"],
                    days=held,
                    reason=reason,
                    fees=round(round_trip_fees, 2),
                    pnl=round(pnl, 2),
                    oos=pos["entryIdx"] >= split_idx,
                )
                trades.append(tr)
                if tr["oos"]:
                    oos_trades.append(tr)
                pos = None

        # 2. Only enter on next open if we were ALREADY FLAT before this bar opened!
        if was_flat and pos is None and i < len(clean) - 1:
            p_close = closes[prev_idx]
            rsi_val = rsis[prev_idx]
            atr_val = atrs[prev_idx]
            if (
                atr_val
                and atr_val > 0
                and rsi_val is not None
                and p_close >= ema20s[prev_idx]
                and ema20s[prev_idx] >= ema50s[prev_idx]
                and 48 <= rsi_val <= 68
            ):
                entry_px = b["open"] * (1 + slip)
                stop_dist = atr_val * stop_mult
                fixed_est = 65.0
                usable_risk = max(0.0, cash * (cfg.risk / 100.0) - fixed_est)
                max_risk_qty = int(usable_risk // max(0.01, stop_dist + entry_px * 0.0022))
                max_alloc_qty = int(max(0.0, cash * (cfg.allocation / 100.0) - fixed_est) // max(0.01, entry_px * 1.0012))
                qty = min(max_risk_qty, max_alloc_qty)
                target = swing_exit(clean[:i],entry_px,stop_dist,cfg.maxDays,atr_val,qty,slip)
                if target is not None:
                    buy_fee = estimate_cnc_leg(qty * entry_px, is_sell=False)["withBrokerage"]
                    outlay = qty * entry_px + buy_fee
                    if outlay <= cash:
                        cash -= outlay
                        total_fees += buy_fee
                        pos = dict(
                            signalDate=str(clean[prev_idx]["time"])[:10],
                            entryDate=str(b["time"])[:10],
                            entryIdx=i,
                            entry=entry_px,
                            stop=entry_px - stop_dist,
                            target=target,
                            qty=qty,
                            buyFee=buy_fee,
                        )
                        # Entry-day stop-loss & target check (stop checked strictly BEFORE target!)
                        ed_reason = None
                        ed_exit_raw = None
                        if b["low"] <= pos["stop"]:
                            ed_exit_raw, ed_reason = pos["stop"], "Stop (entry day)"
                        elif b["high"] >= pos["target"]:
                            ed_exit_raw, ed_reason = pos["target"], "Target (entry day)"
                        elif i == len(clean) - 1:
                            ed_exit_raw, ed_reason = b["close"], "Test end"
                        if ed_reason and ed_exit_raw is not None:
                            exit_px = ed_exit_raw * (1 - slip)
                            sell_fee = estimate_cnc_leg(pos["qty"] * exit_px, is_sell=True)["withBrokerage"]
                            cash += pos["qty"] * exit_px - sell_fee
                            rt_fees = pos["buyFee"] + sell_fee
                            total_fees += sell_fee
                            pnl = pos["qty"] * (exit_px - pos["entry"]) - rt_fees
                            tr = dict(
                                signalDate=pos["signalDate"],
                                entryDate=pos["entryDate"],
                                exitDate=str(b["time"])[:10],
                                entry=round(pos["entry"], 2),
                                exit=round(exit_px, 2),
                                qty=pos["qty"],
                                days=1,
                                reason=ed_reason,
                                fees=round(rt_fees, 2),
                                pnl=round(pnl, 2),
                                oos=pos["entryIdx"] >= split_idx,
                            )
                            trades.append(tr)
                            if tr["oos"]:
                                oos_trades.append(tr)
                            pos = None

        equity = cash + (pos["qty"] * b["close"] if pos else 0.0)
        peak = max(peak, equity)
        if peak > 0:
            max_dd = max(max_dd, 100.0 * (1.0 - equity / peak))

    wins = [t["pnl"] for t in trades if t["pnl"] > 0]
    losses = [t["pnl"] for t in trades if t["pnl"] <= 0]
    gross_win = sum(wins)
    gross_loss = abs(sum(losses))
    profit_factor = round(gross_win / gross_loss, 2) if gross_loss > 0 else None
    expectancy = round(sum(t["pnl"] for t in trades) / len(trades), 2) if trades else 0.0
    avg_win = round(gross_win / len(wins), 2) if wins else 0.0
    avg_loss = round(sum(losses) / len(losses), 2) if losses else 0.0
    avg_days = round(sum(t["days"] for t in trades) / len(trades), 1) if trades else 0.0
    bnh_pct = round(100.0 * (clean[-1]["close"] / clean[55]["open"] - 1.0), 2) if clean[55]["open"] > 0 else 0.0
    oos_wins = sum(t["pnl"] > 0 for t in oos_trades)
    if len(trades) < 10:
        warnings.append("Fewer than 10 trades. Sample is too small to judge reliability.")
    if gap_stops > 0:
        warnings.append(f"{gap_stops} gap stop(s) slipped below the planned stop price.")
    return dict(
        start=str(clean[55]["time"])[:10],
        end=str(clean[-1]["time"])[:10],
        sessions=len(clean) - 55,
        tradesCount=len(trades),
        wins=len(wins),
        winRate=round(100.0 * len(wins) / len(trades), 1) if len(trades) >= 10 else None,
        profitFactor=profit_factor,
        expectancyRs=expectancy,
        avgWinRs=avg_win,
        avgLossRs=avg_loss,
        gapStops=gap_stops,
        buyAndHoldPct=bnh_pct,
        oosTrades=len(oos_trades),
        oosWinRate=round(100.0 * oos_wins / len(oos_trades), 1) if len(oos_trades) >= 5 else None,
        oosNetRs=round(sum(t["pnl"] for t in oos_trades), 2),
        netPct=round(100.0 * (cash / cfg.capital - 1.0), 2),
        endingCapital=round(cash, 2),
        maxDrawdownPct=round(max_dd, 2),
        totalFees=round(total_fees, 2),
        avgDays=avg_days,
        warnings=warnings,
        trades=trades[-30:],
    )


class HistoryEnricher:
    """Rate-limited background enricher fetching Upstox V3 daily bars once per day."""

    def __init__(self):
        self.lock = threading.Lock()
        self.running = False
        self.done = 0
        self.total = 0
        self.last_error: str | None = None
        self.day_key = ""

    def ensure_started(self, token: str, day_key: str, symbols: list[str]) -> dict:
        with self.lock:
            if self.day_key != day_key:
                self.day_key = day_key
                self.done = 0
                self.last_error = None
            cached_count = sum(
                1 for s in symbols if _read_cached_bars(s, day_key) is not None
            )
            self.total = len(symbols)
            self.done = cached_count
            if not self.running and cached_count < len(symbols):
                self.running = True
                threading.Thread(
                    target=self._run,
                    args=(token, day_key, list(symbols)),
                    daemon=True,
                    name="swing-v3-enricher",
                ).start()
            return dict(
                running=self.running,
                enriched=self.done,
                eligible=self.total,
                error=self.last_error,
            )

    def _run(self, token: str, day_key: str, symbols: list[str]) -> None:
        try:
            for sym in symbols:
                if _read_cached_bars(sym, day_key) is not None:
                    continue
                try:
                    fetch_daily_bars(token, sym, day_key)
                except HTTPException as exc:
                    if exc.status_code == 429:
                        with self.lock:
                            self.last_error = "Upstox rate limit hit; paused enrichment for 15s."
                        time.sleep(15)
                        continue
                    if exc.status_code in (401, 403):
                        with self.lock:
                            self.last_error = exc.detail
                        break
                except Exception:
                    pass
                with self.lock:
                    self.done += int(_cache_file(sym,day_key).is_file())
                time.sleep(0.28)
        finally:
            with self.lock:
                self.running = False


enricher = HistoryEnricher()


def _staleness_reason(trade_ts, hist_asof: str | None, now: datetime) -> str | None:
    """Reject outdated quotes or candle history before marking any plan V3 verified."""
    from datetime import date as _date

    if trade_ts is None:
        return "Missing quote trade timestamp"
    if isinstance(trade_ts, str):
        try:
            traded_dt = datetime.fromisoformat(trade_ts)
            if traded_dt.tzinfo is None:
                traded_dt = traded_dt.replace(tzinfo=IST)
            trade_sec = traded_dt.timestamp()
        except ValueError:
            return "Invalid quote trade timestamp"
    else:
        trade_sec = float(trade_ts)
        traded_dt = datetime.fromtimestamp(trade_sec, IST)

    if trade_sec > now.timestamp() + 5:
        return "Quote timestamp is in the future (check clock)"
    traded_day = traded_dt.astimezone(IST).date()
    if (now.date() - traded_day).days > 7:
        return f"Stale quote ({traded_day.isoformat()})"
    if market_check.market_hours(now) and market_check.freshness(trade_sec,now)!="Recent":
        return "Stale intraday quote"
    if hist_asof:
        try:
            h_day = _date.fromisoformat(hist_asof[:10])
        except ValueError:
            return "Invalid daily history date"
        if (now.date() - h_day).days > 7:
            return f"Stale daily history ({h_day.isoformat()})"
        if (traded_day - h_day).days > 5:
            return f"History lags quote ({h_day.isoformat()} vs {traded_day.isoformat()})"
    return None


def build_swing_report(snapshot: dict, cfg: SwingBudget, now: datetime) -> dict:
    min_d, max_d, label, stop_mult, min_turn = bracket_params(cfg)
    day_key = now.date().isoformat()
    today_str = day_key
    raw_rows = snapshot.get("rows", [])
    breadth = market_plans.compute_breadth(raw_rows)
    regime = breadth.get("regime", "Mixed")

    eligible_symbols: list[tuple[float, str]] = []
    out_rows: list[dict] = []

    for q in raw_rows:
        sym = q["symbol"]
        series = q.get("series", "")
        price = q.get("price") or 0
        vol = q.get("volume") or 0
        avg = q.get("average") or price
        pct = q.get("pct")
        turnover = avg * vol if vol > 0 and avg > 0 else 0

        item = dict(
            symbol=sym,
            series=series,
            price=price,
            pct=pct,
            trade=q.get("trade"),
            turnover=round(turnover),
            verified=False,
            score=None,
            conviction=None,
            evidence=[],
            warnings=[],
            reason=None,
            metrics=None,
            plan=None,
        )

        if series != "EQ":
            item["reason"] = "Outside regular EQ series"
            out_rows.append(item)
            continue
        if not price or price < 20 or turnover < min_turn:
            item["reason"] = f"Below ₹20 or ₹{min_turn / 10_000_000:.0f} Cr turnover"
            out_rows.append(item)
            continue
        if pct is None or not vol:
            item["reason"] = "Missing price or volume"
            out_rows.append(item)
            continue
        if abs(pct) >= 12.0:
            item["reason"] = "Extreme single-day move (≥12%)"
            out_rows.append(item)
            continue

        eligible_symbols.append((turnover, sym))

        bars = _read_cached_bars(sym, day_key)
        metrics = (
            compute_swing_metrics(
                bars, price, vol, q.get("high"), q.get("low"), today_str, now
            )
            if bars
            else None
        )
        if metrics is not None:
            stale_msg = _staleness_reason(q.get("trade"), metrics["asof"], now)
            if stale_msg:
                item["reason"] = stale_msg
                out_rows.append(item)
                continue
            sc, conv, ev, warn, plan = screened_candidate(price,metrics,cfg,stop_mult,q,regime,bars)
            item.update(
                verified=True,
                score=sc,
                conviction=conv,
                evidence=ev,
                warnings=warn,
                metrics=metrics,
                plan=plan,
            )
            if plan is None:
                item["reason"] = warn[-1]
        else:
            base = 50.0 + 18.0 * max(-1.0, min(1.0, pct / 4.0))
            op = q.get("open")
            if op and op > 0:
                base += 10.0 * max(-1.0, min(1.0, (price / op - 1.0) / 0.025))
            if avg and avg > 0:
                base += 10.0 * max(-1.0, min(1.0, (price / avg - 1.0) / 0.015))
            base += 8.0 * max(-1.0, min(1.0, turnover / 500_000_000))
            item.update(
                verified=False,
                score=round(max(0.0, min(100.0, base)), 1),
                conviction="Pending",
                warnings=["Loading 12m daily history"],
            )
        out_rows.append(item)

    eligible_symbols.sort(reverse=True)
    ordered_syms = [s for _, s in eligible_symbols]

    token = upstox.env_token()
    if token and ordered_syms:
        enr_status = enricher.ensure_started(token, day_key, ordered_syms)
    else:
        enr_status = dict(
            running=False,
            enriched=sum(1 for s in ordered_syms if _read_cached_bars(s, day_key) is not None),
            eligible=len(ordered_syms),
            error=None,
        )

    out_rows.sort(
        key=lambda x: (
            bool(x["reason"]),
            0 if x["verified"] else 1,
            -(x["score"] or 0),
            -x["turnover"],
            x["symbol"],
        )
    )
    counts = Counter(r["reason"] for r in out_rows if r["reason"])
    verified_count = sum(r["verified"] and not r["reason"] for r in out_rows)
    return dict(
        bracket=cfg.bracket,
        label=label,
        minDays=min_d,
        maxDays=max_d,
        stopAtrMult=stop_mult,
        total=snapshot.get("total", len(raw_rows)),
        checked=len(raw_rows),
        eligible=len(ordered_syms),
        verified=verified_count,
        busy=snapshot.get("busy", False),
        completed=snapshot.get("completed"),
        error=snapshot.get("error"),
        breadth=breadth,
        enrichment=enr_status,
        counts=counts,
        rows=out_rows,
    )


@router.post("/swing-plans")
def swing_plans(cfg: SwingBudget):
    return build_swing_report(market_check.board.read(), cfg, datetime.now(IST))


@router.post("/swing-analyze")
def swing_analyze(cfg: SwingBudget):
    """Fetch & analyze ANY NSE symbol immediately for the chosen duration bracket."""
    if not cfg.symbol:
        raise HTTPException(422, "Provide a valid NSE ticker symbol.")
    token = upstox.env_token()
    if not token:
        raise HTTPException(401, "Upstox Analytics Token is required.")
    now = datetime.now(IST)
    day_key = now.date().isoformat()
    _, _, label, stop_mult, _ = bracket_params(cfg)
    bars = fetch_daily_bars(token, cfg.symbol, day_key)
    snap_rows = market_check.board.read().get("rows", [])
    live_row = next((x for x in snap_rows if x["symbol"] == cfg.symbol), None)
    if live_row is None:
        live_row = upstox.quote_for(token, cfg.symbol)
    breadth = market_plans.compute_breadth(snap_rows)
    metrics = compute_swing_metrics(
        bars,
        live_row.get("price"),
        live_row.get("volume"),
        live_row.get("high"),
        live_row.get("low"),
        day_key,
        now,
    )
    if metrics is None:
        raise HTTPException(422, f"Insufficient daily history for {cfg.symbol}.")
    stale_msg = _staleness_reason(live_row.get("trade"), metrics["asof"], now)
    if stale_msg:
        raise HTTPException(422, f"{cfg.symbol}: {stale_msg}. Refresh quotes and history first.")
    sc, conv, ev, warn, plan = screened_candidate(
        live_row.get("price") or metrics["lastClose"],metrics,cfg,stop_mult,live_row,
        breadth.get("regime","Mixed"),bars)
    return dict(
        symbol=cfg.symbol,
        reason=None if plan else warn[-1],
        series=live_row.get("series", "EQ"),
        price=live_row.get("price") or metrics["lastClose"],
        pct=live_row.get("pct"),
        bracket=cfg.bracket,
        label=label,
        minDays=cfg.minDays,
        maxDays=cfg.maxDays,
        stopAtrMult=stop_mult,
        verified=True,
        score=sc,
        conviction=conv,
        evidence=ev,
        warnings=warn,
        metrics=metrics,
        plan=plan,
    )


@router.post("/swing-backtest")
def swing_backtest(cfg: SwingBudget):
    """Run strictly causal CNC daily backtest for ANY symbol on its duration bracket."""
    if not cfg.symbol:
        raise HTTPException(422, "Provide a valid NSE ticker symbol.")
    token = upstox.env_token()
    if not token:
        raise HTTPException(401, "Upstox Analytics Token is required.")
    now = datetime.now(IST)
    day_key = now.date().isoformat()
    _, _, label, stop_mult, _ = bracket_params(cfg)
    bars = fetch_daily_bars(token, cfg.symbol, day_key)
    res = run_swing_backtest(bars, cfg, stop_mult)
    return dict(
        symbol=cfg.symbol,
        label=label,
        minDays=cfg.minDays,
        maxDays=cfg.maxDays,
        stopAtrMult=stop_mult,
        source="Upstox Historical V3",
        **res,
    )
