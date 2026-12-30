"""Cross-stock quantitative research lab.

Provides:
  1. Cross-stock backtesting across all disk-cached Upstox V3 daily histories
     with strict walk-forward split (first 60% IS / last 40% OOS).
  2. Historical score calibration table (actual win rate, profit factor,
     expectancy, and net % per score bucket — never illustrative numbers).
  3. Separate Mean-Reversion / Recovery scanner (IIFL-style oversold quality
     pullbacks with stabilization confirmation).
  4. Fair capital-exposure metrics (time in market %, return on deployed
     capital, per-trade Sharpe proxy) + deterministic Monte Carlo bootstrap
     drawdown & losing-streak simulation.

Strictly read-only (zero order placement). Explicitly discloses survivorship
bias and corporate-action exclusion assumptions.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
import random
from statistics import median, pstdev
import re
import threading
from typing import Literal
from urllib.parse import quote as url_quote
import xml.etree.ElementTree as ET

import httpx
from fastapi import APIRouter, HTTPException, Path as ApiPath
from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import swing_plans as sp
from .nse import SYMBOL

router = APIRouter(prefix="/upstox", tags=["Upstox quant lab"])

INDEX_ROOT = sp.CACHE_ROOT.parent / "index_candles"
EVENT_PATTERNS = [
    ("Results / Earnings", re.compile(r"\b(q[1-4]|results|earnings|profit|loss|revenue|ebitda|pat)\b", re.I)),
    ("Dividend", re.compile(r"\bdividend\b", re.I)),
    ("Split / Bonus", re.compile(r"\b(split|bonus|sub-division)\b", re.I)),
    ("Order Win", re.compile(r"\b(order win|contract|bagged|awarded|l1 bidder|loi)\b", re.I)),
    ("SEBI / Penalty", re.compile(r"\b(sebi|penalty|fine|notice|raid|fraud|ed|show cause|ban|default)\b", re.I)),
    ("Merger / Demerger", re.compile(r"\b(merger|demerger|acquisition|takeover|buyout|stake sale)\b", re.I)),
    ("Promoter / Block", re.compile(r"\b(promoter|pledge|block deal|bulk deal|insider)\b", re.I)),
]

_cal_cache: dict[tuple, dict] = {}
_cal_lock = threading.Lock()


class QuantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    strategy: Literal["momentum", "mean_reversion"] = "momentum"
    bracket: Literal["short", "swing", "medium", "long", "custom"] = "swing"
    minDays: int = Field(default=5, ge=1, le=120)
    maxDays: int = Field(default=15, ge=1, le=180)
    capital: int = Field(default=210000, ge=1000, le=1_000_000_000)
    risk: float = Field(default=1.0, gt=0, le=5)
    allocation: float = Field(default=15.0, gt=0, le=100)
    slippageBps: int = Field(default=10, ge=0, le=200)
    maxStocks: int = Field(default=4000, ge=20, le=4000)
    adaptive: bool = True
    niftyFilter: bool = False
    minNetRR: float = Field(default=0.0, ge=0.0, le=5.0)
    minRvol: float = Field(default=0.0, ge=0.0, le=10.0)
    outperformNifty: bool = False

    @model_validator(mode="after")
    def sync_bracket(self):
        if self.bracket != "custom":
            lo, hi, _, _, _ = sp.PRESETS[self.bracket]
            self.minDays = lo
            self.maxDays = hi
        elif self.maxDays < self.minDays:
            raise ValueError("maxDays must be greater than or equal to minDays.")
        return self

    def to_swing_budget(self) -> sp.SwingBudget:
        return sp.SwingBudget(
            bracket=self.bracket,
            minDays=self.minDays,
            maxDays=self.maxDays,
            capital=self.capital,
            risk=self.risk,
            allocation=self.allocation,
            slippageBps=self.slippageBps,
        )


def _latest_cache_dir() -> tuple[str | None, list[Path]]:
    if not sp.CACHE_ROOT.exists():
        return None, []
    dirs = sorted(
        [d for d in sp.CACHE_ROOT.iterdir() if d.is_dir()],
        key=lambda d: d.name,
        reverse=True,
    )
    for d in dirs:
        files = sorted(d.glob("*.json"))
        if files:
            return d.name, files
    return None, []


def _load_bars_file(path: Path) -> list[dict]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list) and data:
            return sp._sanitize_bars(data)
    except Exception:
        pass
    return []


def _load_index_context() -> tuple[dict[str, bool], dict[str, float], list[dict]]:
    """Load cached NIFTY 50 regime/returns and sector relative-strength snapshot."""
    nifty_bull: dict[str, bool] = {}
    nifty_ret20: dict[str, float] = {}
    sectors: list[dict] = []
    if not INDEX_ROOT.exists():
        return nifty_bull, nifty_ret20, sectors
    dirs = sorted(
        [d for d in INDEX_ROOT.iterdir() if d.is_dir()],
        key=lambda d: d.name,
        reverse=True,
    )
    if not dirs:
        return nifty_bull, nifty_ret20, sectors
    latest_dir = next((d for d in dirs if (d/"NIFTY50.json").is_file()),dirs[0])
    nifty_file = latest_dir / "NIFTY50.json"
    nifty_last_ret20 = None
    if nifty_file.exists():
        nb = _load_bars_file(nifty_file)
        nc = [b["close"] for b in nb]
        n_ema50 = sp._ema_series(nc, 50)
        for i, b in enumerate(nb):
            d = str(b["time"])[:10]
            if i >= 50:
                nifty_bull[d] = nc[i] >= n_ema50[i]
            if i >= 20 and nc[i - 20] > 0:
                nifty_ret20[d] = 100.0 * (nc[i] / nc[i - 20] - 1.0)
        if len(nc) >= 21 and nc[-21] > 0:
            nifty_last_ret20 = round(100.0 * (nc[-1] / nc[-21] - 1.0), 2)
    index_files={}
    for d in dirs[:3]:
        for path in d.glob("*.json"):
            index_files.setdefault(path.stem,path)
    for f in sorted(index_files.values()):
        sb = _load_bars_file(f)
        if len(sb) < 55:
            continue
        sc = [b["close"] for b in sb]
        ema50 = sp._ema_series(sc, 50)[-1]
        r20 = round(100.0 * (sc[-1] / sc[-21] - 1.0), 2) if len(sc) >= 21 and sc[-21] > 0 else None
        rs = round(r20 - nifty_last_ret20, 2) if (r20 is not None and nifty_last_ret20 is not None and f.stem != "NIFTY50" and str(sb[-1]["time"])[:10] in nifty_ret20 and str(sb[-1]["time"])[:10] == max(nifty_ret20)) else None
        sectors.append(
            dict(
                index=f.stem,
                close=round(sc[-1], 2),
                ret20Pct=r20,
                rsVsNifty20=rs,
                aboveEma50=sc[-1] >= ema50,
                asof=str(sb[-1]["time"])[:10],
            )
        )
    sectors.sort(key=lambda x: (x["index"] != "NIFTY50", -(x["rsVsNifty20"] if x["rsVsNifty20"] is not None else -999)))
    return nifty_bull, nifty_ret20, sectors


def _has_large_jump(bars: list[dict], start: int = 0) -> bool:
    for i in range(max(1, start), len(bars)):
        prev_c = bars[i - 1]["close"]
        if prev_c > 0 and abs(bars[i]["close"] / prev_c - 1.0) > 0.22:
            return True
    return False


def _momentum_signal_score(
    i: int,
    closes: list[float],
    vols: list[float],
    ema20s: list[float],
    ema50s: list[float],
    rsis: list[float | None],
    bars: list[dict],
    max_days: int,
) -> float | None:
    """Causal Momentum score strictly using data up to bar i (zero look-ahead)."""
    rsi = rsis[i]
    if rsi is None:
        return None
    p = closes[i]
    if not (p >= ema20s[i] and ema20s[i] >= ema50s[i] and 48 <= rsi <= 68):
        return None

    score = 45.0
    score += 12.0 if max_days <= 15 else 10.0  # above EMA20
    score += 10.0 if max_days <= 15 else 12.0  # EMA20/50 stack
    if i >= 20 and closes[i - 20] > 0:
        ret20 = 100.0 * (p / closes[i - 20] - 1.0)
        if ret20 > 2.0:
            score += 9.0
        elif ret20 < -5.0:
            score -= 8.0
    score += 8.0  # constructive RSI 48–68

    if i >= 21:
        prior_v = vols[i - 20 : i]
        avg_v = sum(prior_v) / 20.0
        if avg_v > 0:
            rv = vols[i] / avg_v
            if rv >= 1.5:
                score += 8.0
            elif rv >= 1.2:
                score += 5.0
            elif rv < 0.7:
                score -= 5.0

    # Resistance proximity penalty (strictly causal prior 20/250 bars!)
    h20 = max(b["high"] for b in bars[max(0, i - 20) : i])
    if h20 > 0:
        dist_h20 = 100.0 * (p / h20 - 1.0)
        if p > h20:
            score += 6.0
        elif -3.0 <= dist_h20 <= -0.2:
            score -= 6.0
    return round(max(0.0, min(100.0, score)), 1)


def _mean_reversion_signal_score(
    i: int,
    closes: list[float],
    vols: list[float],
    ema20s: list[float],
    ema200s: list[float] | None,
    rsis: list[float | None],
    bars: list[dict],
) -> tuple[float | None, dict | None]:
    """Causal IIFL-style mean-reversion / recovery score using data up to bar i."""
    rsi = rsis[i]
    if rsi is None or i < 60:
        return None, None
    p = closes[i]
    o = bars[i]["open"]
    if p < 30.0:
        return None, None

    h60 = max(b["high"] for b in bars[i - 60 : i])
    if h60 <= 0:
        return None, None
    dd60 = 100.0 * (p / h60 - 1.0)  # negative percentage below 60d high

    # Require genuine pullback/selloff (-10% to -42%) and oversold RSI (<=40)
    if not (-42.0 <= dd60 <= -10.0) or rsi > 40.0:
        return None, None

    # Stabilization confirmation: stop falling blindly!
    green_candle = p > o
    higher_close = p > closes[i - 1]
    if not (green_candle or higher_close):
        return None, None

    prior_v = vols[i - 20 : i]
    avg_v = sum(prior_v) / 20.0
    if avg_v < 25_000:
        return None, None
    rvol = vols[i] / avg_v if avg_v > 0 else 0.0

    # Score (0–100, calibrated transparently)
    score = 45.0
    if -30.0 <= dd60 <= -12.0:
        score += 14.0
    elif -42.0 <= dd60 < -30.0:
        score += 4.0  # deeper crash carries more structural risk

    if 24.0 <= rsi <= 36.0:
        score += 14.0
    elif rsi < 24.0:
        score += 6.0  # extreme oversold can keep sliding

    if green_candle and higher_close:
        score += 10.0
    else:
        score += 5.0

    if rvol >= 1.5:
        score += 9.0
    elif rvol >= 1.1:
        score += 5.0
    elif rvol < 0.7:
        score -= 4.0

    above_ema200 = None
    if ema200s is not None and i >= 200:
        above_ema200 = p >= ema200s[i]
        if above_ema200:
            score += 8.0
        else:
            score -= 8.0

    score = round(max(0.0, min(100.0, score)), 1)
    rebound_room = 100.0 * (ema20s[i] / p - 1.0) if p > 0 else 0.0
    meta = dict(
        drawdown60Pct=round(dd60, 2),
        high60=round(h60, 2),
        rsi14=rsi,
        rvol20=round(rvol, 2),
        greenCandle=green_candle,
        higherClose=higher_close,
        ema20=round(ema20s[i], 2),
        aboveEma200=above_ema200,
        roomToEma20Pct=round(rebound_room, 2),
    )
    return score, meta


def _simulate_symbol_trades(
    symbol: str,
    bars: list[dict],
    req: QuantRequest,
    stop_mult: float,
    nifty_bull: dict[str, bool] | None = None,
    nifty_ret20: dict[str, float] | None = None,
) -> tuple[list[dict], int, int]:
    """Run strictly causal single-symbol simulation. Returns (trades, total_bars, held_bars)."""
    min_need = max(70, req.maxDays + 25)
    if len(bars) < min_need:
        return [], 0, 0
    if _has_large_jump(bars, start=40):
        return [], 0, 0  # exclude potential unadjusted splits/bonuses honestly!

    closes = [b["close"] for b in bars]
    vols = [b["volume"] for b in bars]
    ema20s = sp._ema_series(closes, 20)
    ema50s = sp._ema_series(closes, 50)
    ema200s = sp._ema_series(closes, 200) if len(closes) >= 200 else None
    rsis = sp._wilder_rsi_series(closes, 14)
    atrs = sp._wilder_atr_series(bars, 14)

    slip = req.slippageBps / 10000.0
    start_idx = 62
    split_idx = start_idx + int((len(bars) - start_idx) * 0.6)
    pos = None
    trades: list[dict] = []
    held_bars = 0

    for i in range(start_idx, len(bars)):
        was_flat = pos is None
        prev_idx = i - 1
        b = bars[i]

        if pos is not None:
            held_bars += 1
            reason = None
            exit_raw = None
            held = i - pos["entryIdx"] + 1
            if b["open"] <= pos["stop"]:
                exit_raw, reason = b["open"], "Gap stop"
            elif b["open"] >= pos["target"]:
                exit_raw, reason = pos["target"], "Gap target"
            elif b["low"] <= pos["stop"]:
                exit_raw, reason = pos["stop"], "Stop"
            elif b["high"] >= pos["target"]:
                exit_raw, reason = pos["target"], "Target"
            elif held >= req.maxDays:
                exit_raw, reason = b["close"], f"Max hold ({req.maxDays}d)"
            elif i == len(bars) - 1:
                exit_raw, reason = b["close"], "Test end"
            if reason and exit_raw is not None:
                exit_px = exit_raw * (1 - slip)
                sell_fee = sp.estimate_cnc_leg(pos["qty"] * exit_px, is_sell=True)[
                    "withBrokerage"
                ]
                rt_fees = pos["buyFee"] + sell_fee
                pnl = pos["qty"] * (exit_px - pos["entry"]) - rt_fees
                outlay = pos["qty"] * pos["entry"] + pos["buyFee"]
                net_pct = 100.0 * pnl / outlay if outlay > 0 else 0.0
                trades.append(
                    dict(
                        symbol=symbol,
                        score=pos["score"],
                        entryDate=pos["entryDate"],
                        exitDate=str(b["time"])[:10],
                        days=held,
                        reason=reason,
                        outlay=round(outlay, 2),
                        fees=round(rt_fees, 2),
                        pnl=round(pnl, 2),
                        netPct=round(net_pct, 3),
                        gapStop=(reason == "Gap stop"),
                        oos=(pos["entryIdx"] >= split_idx),
                    )
                )
                pos = None

        if was_flat and pos is None and i < len(bars) - 1:
            atr_val = atrs[prev_idx]
            if not atr_val or atr_val <= 0:
                continue
            sig_score: float | None = None
            target_override: float | None = None
            eff_stop_mult = stop_mult
            if req.strategy == "momentum":
                sig_score = _momentum_signal_score(
                    prev_idx, closes, vols, ema20s, ema50s, rsis, bars, req.maxDays
                )
            else:
                sig_score, mr_meta = _mean_reversion_signal_score(
                    prev_idx, closes, vols, ema20s, ema200s, rsis, bars
                )
                eff_stop_mult = min(stop_mult, 1.8)
                if mr_meta is not None:
                    target_override = mr_meta["ema20"]

            if sig_score is None:
                continue

            # Optional causal filters (evaluated strictly on prev_idx — zero look-ahead!)
            sig_date = str(bars[prev_idx]["time"])[:10]
            if req.niftyFilter and not (nifty_bull or {}).get(sig_date):
                continue
            if req.minRvol > 0 and prev_idx >= 21:
                avg_v = sum(vols[prev_idx - 20 : prev_idx]) / 20.0
                if avg_v <= 0 or (vols[prev_idx] / avg_v) < req.minRvol:
                    continue
            if req.outperformNifty and (not nifty_ret20 or sig_date not in nifty_ret20 or prev_idx<20):
                continue
            if req.outperformNifty:
                if closes[prev_idx - 20] <= 0:
                    continue
                s_ret20 = 100.0 * (closes[prev_idx] / closes[prev_idx - 20] - 1.0)
                if s_ret20 <= nifty_ret20[sig_date]:
                    continue

            entry_px = b["open"] * (1 + slip)
            stop_dist = atr_val * eff_stop_mult
            if stop_dist <= 0 or entry_px <= stop_dist:
                continue
            fixed_est = 65.0
            usable_risk = max(0.0, req.capital * (req.risk / 100.0) - fixed_est)
            max_risk_qty = int(usable_risk // max(0.01, stop_dist + entry_px * 0.0022))
            max_alloc_qty = int(
                max(0.0, req.capital * (req.allocation / 100.0) - fixed_est)
                // max(0.01, entry_px * 1.0012)
            )
            qty = min(max_risk_qty, max_alloc_qty)
            if qty <= 0:
                continue
            if req.adaptive:
                target_px = sp.swing_exit(bars[:i],entry_px,stop_dist,req.maxDays,atr_val,qty,slip,
                                          rr=max(sp.room.SWING_RR,req.minNetRR),ceiling=target_override)
            else:
                # Original benchmark for controlled research comparisons only.
                target_px = (min(target_override,entry_px+1.8*stop_dist)
                             if target_override and target_override>entry_px*1.02 else entry_px+2*stop_dist)
                win = qty*(target_px-entry_px)-sp.estimate_cnc_charges(entry_px,target_px,qty)["withBrokerage"]
                loss = qty*(stop_dist+entry_px*slip)+sp.estimate_cnc_charges(entry_px,entry_px-stop_dist,qty)["withBrokerage"]
                if req.minNetRR and win<req.minNetRR*loss:
                    continue
            if target_px is None:
                continue
            if qty > 0:
                buy_fee = sp.estimate_cnc_leg(qty * entry_px, is_sell=False)[
                    "withBrokerage"
                ]
                pos = dict(
                    score=sig_score,
                    entryDate=str(b["time"])[:10],
                    entryIdx=i,
                    entry=entry_px,
                    stop=entry_px - stop_dist,
                    target=target_px,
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
                elif i == len(bars) - 1:
                    ed_exit_raw, ed_reason = b["close"], "Test end"
                if ed_reason and ed_exit_raw is not None:
                    exit_px = ed_exit_raw * (1 - slip)
                    sell_fee = sp.estimate_cnc_leg(pos["qty"] * exit_px, is_sell=True)[
                        "withBrokerage"
                    ]
                    rt_fees = pos["buyFee"] + sell_fee
                    pnl = pos["qty"] * (exit_px - pos["entry"]) - rt_fees
                    outlay = pos["qty"] * pos["entry"] + pos["buyFee"]
                    net_pct = 100.0 * pnl / outlay if outlay > 0 else 0.0
                    trades.append(
                        dict(
                            symbol=symbol,
                            score=pos["score"],
                            entryDate=pos["entryDate"],
                            exitDate=str(b["time"])[:10],
                            days=1,
                            reason=ed_reason,
                            outlay=round(outlay, 2),
                            fees=round(rt_fees, 2),
                            pnl=round(pnl, 2),
                            netPct=round(net_pct, 3),
                            gapStop=False,
                            oos=(pos["entryIdx"] >= split_idx),
                        )
                    )
                    pos = None

    return trades, max(0, len(bars) - start_idx), held_bars


def _summarize_trades(trades: list[dict]) -> dict:
    if not trades:
        return dict(
            trades=0,
            wins=0,
            winRate=None,
            avgNetPct=0.0,
            medianNetPct=0.0,
            profitFactor=None,
            expectancyRs=0.0,
            avgDays=0.0,
            gapStops=0,
            totalFees=0.0,
            sharpeProxy=None,
            maxConsecLosses=0,
        )
    wins = [t["pnl"] for t in trades if t["pnl"] > 0]
    losses = [t["pnl"] for t in trades if t["pnl"] <= 0]
    pcts = [t["netPct"] for t in trades]
    g_win = sum(wins)
    g_loss = abs(sum(losses))
    pf = round(g_win / g_loss, 2) if g_loss > 0 else None
    std = pstdev(pcts) if len(pcts) >= 2 else 0.0
    sharpe = round((sum(pcts) / len(pcts)) / std, 2) if std > 0 else None
    streak = worst_streak = 0
    for t in trades:
        if t["pnl"] <= 0:
            streak += 1
            worst_streak = max(worst_streak, streak)
        else:
            streak = 0
    return dict(
        trades=len(trades),
        wins=len(wins),
        winRate=round(100.0 * len(wins) / len(trades), 1) if len(trades) >= 10 else None,
        avgNetPct=round(sum(pcts) / len(pcts), 2),
        medianNetPct=round(median(pcts), 2),
        profitFactor=pf,
        expectancyRs=round(sum(t["pnl"] for t in trades) / len(trades), 2),
        avgDays=round(sum(t["days"] for t in trades) / len(trades), 1),
        gapStops=sum(1 for t in trades if t["gapStop"]),
        totalFees=round(sum(t["fees"] for t in trades), 2),
        sharpeProxy=sharpe,
        maxConsecLosses=worst_streak,
    )


def _bucket_label(score: float) -> str:
    if score < 50:
        return "<50"
    if score < 60:
        return "50–59"
    if score < 70:
        return "60–69"
    if score < 80:
        return "70–79"
    if score < 90:
        return "80–89"
    return "90–100"


BUCKETS = ("<50", "50–59", "60–69", "70–79", "80–89", "90–100")


def _calibration_table(trades: list[dict]) -> list[dict]:
    groups: dict[str, list[dict]] = {b: [] for b in BUCKETS}
    for t in trades:
        groups[_bucket_label(t["score"])].append(t)
    rows = []
    for b in BUCKETS:
        s = _summarize_trades(groups[b])
        rows.append(dict(bucket=b, **s))
    return rows


def monte_carlo_bootstrap(
    trades: list[dict],
    allocation_pct: float,
    trials: int = 1000,
    seed: int = 42,
) -> dict | None:
    """Seeded bootstrap of realized per-trade net % returns (scaled by allocation %)."""
    if len(trades) < 10:
        return None
    rng = random.Random(seed)
    sample_len = min(100, len(trades))
    returns = [t["netPct"] / 100.0 for t in trades]
    weight = max(0.01, min(1.0, allocation_pct / 100.0))

    final_returns: list[float] = []
    max_dds: list[float] = []
    worst_streaks: list[int] = []

    for _ in range(trials):
        eq = 1.0
        peak = 1.0
        worst_dd = 0.0
        streak = max_st = 0
        for _ in range(sample_len):
            r = rng.choice(returns)
            eq *= max(0.01, 1.0 + weight * r)
            if eq > peak:
                peak = eq
            dd = 1.0 - eq / peak
            if dd > worst_dd:
                worst_dd = dd
            if r <= 0:
                streak += 1
                if streak > max_st:
                    max_st = streak
            else:
                streak = 0
        final_returns.append((eq - 1.0) * 100.0)
        max_dds.append(worst_dd * 100.0)
        worst_streaks.append(max_st)

    final_returns.sort()
    max_dds.sort()
    worst_streaks.sort()

    def pct(arr, p):
        idx = min(len(arr) - 1, max(0, int(round((p / 100.0) * (len(arr) - 1)))))
        return round(arr[idx], 2)

    return dict(
        trials=trials,
        tradesPerPath=sample_len,
        allocationPct=allocation_pct,
        medianReturnPct=pct(final_returns, 50),
        p05ReturnPct=pct(final_returns, 5),
        p95ReturnPct=pct(final_returns, 95),
        medianMaxDrawdownPct=pct(max_dds, 50),
        p95MaxDrawdownPct=pct(max_dds, 95),
        p99MaxDrawdownPct=pct(max_dds, 99),
        medianWorstStreak=int(worst_streaks[len(worst_streaks) // 2]),
        p95WorstStreak=int(worst_streaks[int(0.95 * (len(worst_streaks) - 1))]),
    )


def simulate_portfolio(trades: list[dict], req: QuantRequest) -> dict:
    """Realistic single-account shared-cash portfolio replay across competing signals.

    Steps chronologically through every candidate trade's entry/exit dates,
    enforcing real cash availability and max concurrent positions (ranked by
    highest causal setup score when multiple signals fire on the same day).
    """
    if not trades:
        return dict(
            startingCapital=req.capital,
            endingEquity=float(req.capital),
            netReturnPct=0.0,
            maxDrawdownPct=0.0,
            maxSlots=max(1, int(100 // max(1.0, req.allocation))),
            tradesTaken=0,
            signalsSkippedNoCash=0,
            maxConcurrent=0,
            winRate=None,
            profitFactor=None,
            totalFees=0.0,
            oosTradesTaken=0,
            oosNetRs=0.0,
        )
    max_slots = max(1, int(100 // max(1.0, req.allocation)))
    by_entry: dict[str, list[dict]] = {}
    for t in trades:
        by_entry.setdefault(t["entryDate"], []).append(t)
    all_dates = sorted(
        {t["entryDate"] for t in trades} | {t["exitDate"] for t in trades}
    )

    cash = float(req.capital)
    open_positions: list[dict] = []
    taken: list[dict] = []
    skipped = 0
    max_concurrent = 0
    peak_eq = cash
    max_dd = 0.0

    for day in all_dates:
        # 1. Release cash for positions exiting BEFORE new entries open today
        still_open = []
        exiting_today = []
        for p in open_positions:
            if p["exitDate"] < day:
                cash += p["outlay"] + p["pnl"]
            elif p["exitDate"] == day:
                exiting_today.append(p)
            else:
                still_open.append(p)
        open_positions = still_open + exiting_today

        # 2. Competing signals ranked deterministically by highest score then symbol
        candidates = sorted(
            by_entry.get(day, []),
            key=lambda x: (-x["score"], x["symbol"]),
        )
        for cand in candidates:
            if len(open_positions) >= max_slots or cand["outlay"] > cash:
                skipped += 1
                continue
            cash -= cand["outlay"]
            open_positions.append(cand)
            taken.append(cand)
        if len(open_positions) > max_concurrent:
            max_concurrent = len(open_positions)

        # 3. Release cash for trades exiting at close/intraday today
        next_open = []
        for p in open_positions:
            if p["exitDate"] <= day:
                cash += p["outlay"] + p["pnl"]
            else:
                next_open.append(p)
        open_positions = next_open

        equity = cash + sum(p["outlay"] for p in open_positions)
        if equity > peak_eq:
            peak_eq = equity
        if peak_eq > 0:
            max_dd = max(max_dd, 100.0 * (1.0 - equity / peak_eq))

    # Settle any remaining open positions
    for p in open_positions:
        cash += p["outlay"] + p["pnl"]
    wins = [t["pnl"] for t in taken if t["pnl"] > 0]
    losses = [t["pnl"] for t in taken if t["pnl"] <= 0]
    g_win = sum(wins)
    g_loss = abs(sum(losses))
    oos_taken = [t for t in taken if t["oos"]]
    return dict(
        startingCapital=req.capital,
        endingEquity=round(cash, 2),
        netReturnPct=round(100.0 * (cash / req.capital - 1.0), 2),
        maxDrawdownPct=round(max_dd, 2),
        maxSlots=max_slots,
        tradesTaken=len(taken),
        signalsSkippedNoCash=skipped,
        maxConcurrent=max_concurrent,
        winRate=round(100.0 * len(wins) / len(taken), 1) if len(taken) >= 10 else None,
        profitFactor=round(g_win / g_loss, 2) if g_loss > 0 else None,
        totalFees=round(sum(t["fees"] for t in taken), 2),
        oosTradesTaken=len(oos_taken),
        oosNetRs=round(sum(t["pnl"] for t in oos_taken), 2),
    )


def run_calibration(req: QuantRequest) -> dict:
    cache_date, files = _latest_cache_dir()
    if not files:
        raise HTTPException(503,"Open Swing plans to load daily histories.")
    # Only historical research may use a broader completed cache during warm-up.
    prior=sorted((d for d in sp.CACHE_ROOT.iterdir() if d.is_dir() and d.name<cache_date),reverse=True)
    if prior:
        older=sorted(prior[0].glob("*.json"))
        if len(files)<.8*len(older):
            cache_date,files=prior[0].name,older
    latest_mtime = max((f.stat().st_mtime_ns for f in files), default=0)
    nifty_bull, nifty_ret20, sectors = _load_index_context()
    key = (
        cache_date,
        len(files),
        latest_mtime,
        req.strategy,
        req.bracket,
        req.minDays,
        req.maxDays,
        req.capital,
        req.risk,
        req.allocation,
        req.slippageBps,
        req.maxStocks,
        req.niftyFilter, req.adaptive, tuple(sorted(nifty_bull.items())), tuple(sorted(nifty_ret20.items())),
        req.minNetRR,
        req.minRvol,
        req.outperformNifty,
    )
    with _cal_lock:
        if key in _cal_cache:
            return _cal_cache[key]

    cfg = req.to_swing_budget()
    min_d, max_d, label, stop_mult, _ = sp.bracket_params(cfg)

    all_trades: list[dict] = []
    tested = skipped = total_bars = held_bars = 0

    for path in files[: req.maxStocks]:
        bars = _load_bars_file(path)
        sym = path.stem
        t_list, t_bars, h_bars = _simulate_symbol_trades(
            sym, bars, req, stop_mult, nifty_bull, nifty_ret20
        )
        if t_bars == 0:
            skipped += 1
            continue
        tested += 1
        total_bars += t_bars
        held_bars += h_bars
        all_trades.extend(t_list)

    is_trades = [t for t in all_trades if not t["oos"]]
    oos_trades = [t for t in all_trades if t["oos"]]
    time_in_mkt = round(100.0 * held_bars / total_bars, 2) if total_bars > 0 else 0.0
    mc = monte_carlo_bootstrap(all_trades, req.allocation, trials=1000, seed=42)

    all_summary = _summarize_trades(all_trades)
    is_summary = _summarize_trades(is_trades)
    oos_summary = _summarize_trades(oos_trades)

    # Check honestly whether higher OOS score buckets (70+) actually beat lower (<70)
    hi_oos = [t for t in oos_trades if t["score"] >= 70]
    lo_oos = [t for t in oos_trades if t["score"] < 70]
    score_edge_verdict = "Insufficient OOS sample (<20 trades per side)"
    if len(hi_oos) >= 20 and len(lo_oos) >= 20:
        hi_avg = sum(t["netPct"] for t in hi_oos) / len(hi_oos)
        lo_avg = sum(t["netPct"] for t in lo_oos) / len(lo_oos)
        if hi_avg > lo_avg + 0.15:
            score_edge_verdict = f"Scores 70+ outperformed <70 OOS ({hi_avg:+.2f}% vs {lo_avg:+.2f}%)"
        elif hi_avg < lo_avg - 0.15:
            score_edge_verdict = f"Scores 70+ UNDERPERFORMED <70 OOS ({hi_avg:+.2f}% vs {lo_avg:+.2f}%)"
        else:
            score_edge_verdict = f"No clear OOS separation ({hi_avg:+.2f}% vs {lo_avg:+.2f}%)"

    result = dict(
        cacheDate=cache_date,
        strategy=req.strategy,
        bracket=req.bracket,
        label=label,
        minDays=min_d,
        maxDays=max_d,
        stopAtrMult=stop_mult if req.strategy == "momentum" else min(stop_mult, 1.8),
        cachedAvailable=len(files),
        stocksTested=tested,
        stocksSkipped=skipped,
        timeInMarketPct=time_in_mkt,
        overall=all_summary,
        inSample=is_summary,
        outOfSample=oos_summary,
        calibrationAll=_calibration_table(all_trades),
        calibrationOOS=_calibration_table(oos_trades),
        scoreEdgeVerdict=score_edge_verdict,
        portfolio=simulate_portfolio(all_trades, req),
        sectors=sectors,
        niftyAvailable=bool(nifty_bull),
        filters=dict(
            niftyFilter=req.niftyFilter,
            minNetRR=req.minNetRR,
            minRvol=req.minRvol,
            outperformNifty=req.outperformNifty,
        ),
        monteCarlo=mc,
        disclosures=[
            "Survivorship bias: tests currently listed NSE stocks cached from Upstox (delisted/removed companies are absent).",
            "Corporate actions: stocks with any >22% single-day price jump are excluded rather than adjusted.",
            "Entry-day and later ambiguous daily bars check stop-loss strictly before target (conservative).",
            "Shared-cash portfolio replay ranks competing same-day signals by causal setup score and enforces real available cash.",
            "Portfolio drawdown uses entry values for open trades. It misses interim price swings.",
            "The original and adaptive rules share historical samples. Test on unseen sessions before drawing conclusions.",
            "Estimated Indian delivery (CNC) STT, stamp duty, NSE txn, SEBI, GST, sell-side DP ₹23.60, discount brokerage, and configured slippage.",
            "Per-trade Sharpe proxy is not annualized portfolio Sharpe.",
        ],
    )
    with _cal_lock:
        if len(_cal_cache) > 24:
            _cal_cache.clear()
        _cal_cache[key] = result
    return result


def scan_recovery_candidates(req: QuantRequest) -> dict:
    """Scan all disk-cached Upstox V3 stocks for IIFL-style mean-reversion setups."""
    cache_date, files = _latest_cache_dir()
    if not files:
        raise HTTPException(
            503,
            "No cached Upstox V3 daily history files found yet. Open Swing plans first to enrich the universe.",
        )
    cfg = req.to_swing_budget()
    min_d, max_d, label, stop_mult, _ = sp.bracket_params(cfg)
    eff_stop = min(stop_mult, 1.8)
    nifty_bull, nifty_ret20, sectors = _load_index_context()
    candidates: list[dict] = []
    checked = skipped_jump = 0

    for path in files:
        bars = _load_bars_file(path)
        if len(bars) < 70:
            continue
        if _has_large_jump(bars, start=max(0, len(bars) - 65)):
            skipped_jump += 1
            continue
        checked += 1
        closes = [b["close"] for b in bars]
        vols = [b["volume"] for b in bars]
        ema20s = sp._ema_series(closes, 20)
        ema200s = sp._ema_series(closes, 200) if len(closes) >= 200 else None
        rsis = sp._wilder_rsi_series(closes, 14)
        atrs = sp._wilder_atr_series(bars, 14)
        i = len(bars) - 1
        sc, meta = _mean_reversion_signal_score(i, closes, vols, ema20s, ema200s, rsis, bars)
        if sc is None or meta is None:
            continue
        atr = atrs[i]
        if not atr or atr <= 0:
            continue
        price = closes[i]
        stop_dist = atr * eff_stop
        stop_px = round(max(0.05, price - stop_dist), 2)
        if req.niftyFilter and not nifty_bull.get(str(bars[-1]["time"])[:10]):
            continue
        slip_rs = price * (req.slippageBps / 10000.0)
        fixed_est = 65.0
        usable_risk = max(0.0, req.capital * (req.risk / 100.0) - fixed_est)
        qty_risk = int(usable_risk // max(0.01, stop_dist + slip_rs + price * 0.0022))
        qty_alloc = int(
            max(0.0, req.capital * (req.allocation / 100.0) - fixed_est)
            // max(0.01, price * 1.0012)
        )
        qty = min(qty_risk, qty_alloc)
        if qty <= 0:
            continue
        target_px=sp.swing_exit(bars,price,stop_dist,max_d,atr,qty,req.slippageBps/10000,
                                rr=max(req.minNetRR,sp.room.SWING_RR),ceiling=meta["ema20"])
        if target_px is None:
            continue
        fees_tgt = sp.estimate_cnc_charges(price, target_px, qty)["withBrokerage"]
        fees_stp = sp.estimate_cnc_charges(price, stop_px, qty)["withBrokerage"]
        net_gain = round(qty * (target_px*(1-req.slippageBps/10000) - price) - fees_tgt, 2)
        est_loss = round(qty * (price - stop_px + slip_rs) + fees_stp, 2)
        net_rr = round(net_gain / est_loss, 2) if est_loss > 0 and net_gain > 0 else 0.0
        if req.minNetRR > 0 and net_rr < req.minNetRR:
            continue
        if req.minRvol > 0 and meta["rvol20"] < req.minRvol:
            continue
        s_ret20 = round(100.0 * (price / closes[-21] - 1.0), 2) if len(closes) >= 21 and closes[-21] > 0 else None
        benchmark = nifty_ret20.get(str(bars[-1]["time"])[:10])
        rs20 = round(s_ret20-benchmark,2) if s_ret20 is not None and benchmark is not None else None
        if req.outperformNifty and (rs20 is None or rs20 <= 0):
            continue
        warnings = []
        if meta["aboveEma200"] is False:
            warnings.append("Below EMA200 (structural downtrend risk)")
        if meta["rsi14"] < 24:
            warnings.append("Extreme oversold (could keep sliding)")
        if meta["drawdown60Pct"] < -30:
            warnings.append("Deep >30% drawdown — check news/fundamentals")
        if net_rr < 1.2:
            warnings.append(f"Tight rebound R:R ({net_rr:.2f}:1)")
        conviction = (
            "Low"
            if len(warnings) >= 2 or sc < 60
            else "High"
            if sc >= 78 and not warnings
            else "Moderate"
        )
        candidates.append(
            dict(
                symbol=path.stem,
                asof=str(bars[-1]["time"])[:10],
                price=round(price, 2),
                score=sc,
                conviction=conviction,
                drawdown60Pct=meta["drawdown60Pct"],
                high60=meta["high60"],
                rsi14=meta["rsi14"],
                rvol20=meta["rvol20"],
                stabilization="Green + higher close"
                if meta["greenCandle"] and meta["higherClose"]
                else "Green reversal"
                if meta["greenCandle"]
                else "Higher close",
                ema20=meta["ema20"],
                aboveEma200=meta["aboveEma200"],
                entry=round(price, 2),
                stop=stop_px,
                target=target_px,
                qty=qty,
                value=round(qty * price, 2),
                netGain=net_gain,
                estLoss=est_loss,
                netRR=net_rr,
                fees=fees_tgt,
                rsVsNifty20=rs20,
                warnings=warnings,
            )
        )

    candidates.sort(key=lambda x: (-x["score"], -x["netRR"], x["symbol"]))
    return dict(
        cacheDate=cache_date,
        label=label,
        minDays=min_d,
        maxDays=max_d,
        stopAtrMult=eff_stop,
        cachedAvailable=len(files),
        stocksChecked=checked,
        skippedJump=skipped_jump,
        count=len(candidates),
        candidates=candidates[:60],
    )


def run_experiments(req: QuantRequest) -> dict:
    """Controlled side-by-side filter ablation across the exact same cached universe."""
    base = req.model_copy(
        update=dict(adaptive=True,niftyFilter=False, minNetRR=0.0, minRvol=0.0, outperformNifty=False)
    )
    variants = [
        ("Original targets",base.model_copy(update=dict(adaptive=False))),
        ("Adaptive targets",base),
        ("+ NIFTY 50 > EMA50", base.model_copy(update=dict(niftyFilter=True))),
        ("+ Min 1.5 Net R:R", base.model_copy(update=dict(minNetRR=1.5))),
        ("+ Min RVOL ≥ 1.2×", base.model_copy(update=dict(minRvol=1.2))),
        ("+ RS > NIFTY (20d)", base.model_copy(update=dict(outperformNifty=True))),
        (
            "Combined (all 4 filters)",
            base.model_copy(
                update=dict(
                    niftyFilter=True, minNetRR=1.5, minRvol=1.2, outperformNifty=True
                )
            ),
        ),
    ]
    rows = []
    sectors = []
    cache_date = None
    stocks_tested = 0
    for name, v_req in variants:
        res = run_calibration(v_req)
        cache_date = res["cacheDate"]
        stocks_tested = res["stocksTested"]
        sectors = res.get("sectors", [])
        rows.append(
            dict(
                name=name,
                tradesAll=res["overall"]["trades"],
                winRateAll=res["overall"]["winRate"],
                avgNetAll=res["overall"]["avgNetPct"],
                pfAll=res["overall"]["profitFactor"],
                tradesOOS=res["outOfSample"]["trades"],
                winRateOOS=res["outOfSample"]["winRate"],
                avgNetOOS=res["outOfSample"]["avgNetPct"],
                pfOOS=res["outOfSample"]["profitFactor"],
                portfolioNetPct=res["portfolio"]["netReturnPct"],
                portfolioDDPct=res["portfolio"]["maxDrawdownPct"],
                portfolioOOSRs=res["portfolio"]["oosNetRs"],
                portfolioTrades=res["portfolio"]["tradesTaken"],
            )
        )
    return dict(
        cacheDate=cache_date,
        strategy=req.strategy,
        bracket=req.bracket,
        stocksTested=stocks_tested,
        sectors=sectors,
        experiments=rows,
        warning="Testing many variants on the same OOS period risks overfitting. Treat improvements as hypotheses requiring fresh unseen forward data.",
    )


def fetch_symbol_events(symbol: str) -> dict:
    """Free real Google News India RSS check with factual keyword event flags."""
    url = f"https://news.google.com/rss/search?q={url_quote(symbol + ' NSE stock')}&hl=en-IN&gl=IN&ceid=IN:en"
    try:
        resp = httpx.get(url, timeout=10, follow_redirects=True)
        resp.raise_for_status()
        root = ET.fromstring(resp.content)
    except Exception:
        return dict(symbol=symbol, source="Google News India RSS", items=[], tags=[], error="News feed temporarily unavailable.")
    items = []
    tag_set = set()
    for node in root.findall("./channel/item")[:8]:
        title = (node.findtext("title") or "").strip()
        pub = (node.findtext("pubDate") or "").strip()
        link = (node.findtext("link") or "").strip()
        source_el = node.find("source")
        src = (source_el.text or "").strip() if source_el is not None else "News"
        tags = [lbl for lbl, pat in EVENT_PATTERNS if pat.search(title)]
        tag_set.update(tags)
        if title:
            items.append(dict(title=title, source=src, published=pub, url=link, tags=tags))
    return dict(
        symbol=symbol,
        source="Google News India RSS (external untrusted text)",
        count=len(items),
        tags=sorted(tag_set),
        items=items,
        error=None,
    )


@router.post("/calibration")
def calibration(req: QuantRequest):
    return run_calibration(req)


@router.post("/experiments")
def experiments(req: QuantRequest):
    return run_experiments(req)


@router.post("/recovery-scan")
def recovery_scan(req: QuantRequest):
    return scan_recovery_candidates(req)


@router.get("/symbol-events/{symbol}")
def symbol_events(symbol: str = ApiPath(pattern=SYMBOL)):
    return fetch_symbol_events(symbol)
