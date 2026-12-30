"""Full-universe conditional paper breakouts. No orders or portfolio access."""

from collections import Counter
from datetime import datetime, timedelta
from decimal import Decimal, ROUND_FLOOR
import json
import math
import os
from pathlib import Path
from statistics import median
import threading
import time
from pydantic import BaseModel, ConfigDict, Field
from fastapi import APIRouter, HTTPException, Path as ApiPath

from . import upstox, room
from .market import IST
from .market_check import board, market_hours, freshness
from .daily import deadline
from .nse import SYMBOL

router = APIRouter(prefix="/upstox", tags=["Upstox read-only"])

JOURNAL_PATH = Path(__file__).resolve().parent.parent / "backups" / "signal_journal.json"
_journal_lock = threading.Lock()
_context_cache: dict[str, tuple[float, dict]] = {}
_context_lock = threading.Lock()
CONTEXT_TTL = 900  # 15 minutes


class Budget(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)
    capital: int = Field(default=100000, ge=1, le=1000000000)
    risk: float = Field(default=0.5, gt=0, le=5)
    allocation: float = Field(default=10, gt=0, le=100)
    cost: int = Field(default=15, ge=0, le=500)

    def limit(self, pct):
        # Whole rupee capital * a percentage number is already in paise.
        return int(
            (Decimal(self.capital) * Decimal(str(pct))).to_integral_value(
                rounding=ROUND_FLOOR
            )
        )


def session(now):
    if market_hours(now):
        minutes = now.hour * 60 + now.minute
        mode = (
            "opening"
            if minutes < 560
            else "closedEntries"
            if minutes >= 900
            else "intraday"
        )
        boundary = {"opening": (9, 20), "intraday": (15, 0), "closedEntries": (15, 30)}[
            mode
        ]
        return (
            mode,
            now.date(),
            now.replace(hour=boundary[0], minute=boundary[1], second=0, microsecond=0),
        )
    day = now.date()
    if now.hour * 60 + now.minute < 930:
        day -= timedelta(days=1)
    while deadline((day - timedelta(days=1)).isoformat()).date() != day:
        day -= timedelta(days=1)
    return "preview", day, deadline(day.isoformat())


def units_up(n, d):
    return (n + d - 1) // d


def size(row, side, budget, adaptive=False):
    """Integer paise throughout. Round entry, risk distance and target outwards."""
    direction = 1 if side == "buy" else -1
    tick, lot = row.get("tickPaise"), row.get("lot")
    if (
        not tick
        or not lot
        or int(tick) != tick
        or int(lot) != lot
        or min(tick, lot) < 1
    ):
        return None, "Missing tick or lot size"
    tick, lot = int(tick), int(lot)
    high, low = round(row["high"] * 100), round(row["low"] * 100)
    entry = (
        (high // tick + 1) * tick
        if direction == 1
        else (units_up(low, tick) - 1) * tick
    )
    distance = max(
        2 * tick,
        units_up(high - low, 3 * tick) * tick,
        units_up(entry * 5, 1000 * tick) * tick,
    )
    cost = units_up(entry * budget.cost, 10000)
    risk = distance + cost
    stop = entry - direction * distance
    target = entry + direction * units_up(2 * risk + cost, tick) * tick
    floor, ceiling = row.get("floor"), row.get("ceiling")
    if min(stop, entry) <= 0 or not floor or not ceiling:
        return None, "Missing or invalid price bands"
    edge = entry if adaptive else target
    if min(stop, edge) < round(floor*100) or max(stop, edge) > round(ceiling*100):
        return None, "Plan outside quoted price bands"
    qty = min(
        budget.limit(budget.risk) // risk,
        budget.limit(budget.allocation) // (entry + cost),
        int(row["volume"] // 1000),
    )
    qty = (qty // lot) * lot
    if not qty:
        return None, "Budget or volume below one lot"
    return dict(
        side=side,
        entry=entry / 100,
        stop=stop / 100,
        target=target / 100,
        quantity=qty,
        value=qty * entry / 100,
        loss=qty * risk / 100,
        gain=qty * (abs(target - entry) - cost) / 100,
        cost=qty * cost / 100,
    ), None


def clamp(value):
    return max(-1, min(1, value))


def estimate_mis_charges(entry: float, exit_price: float, qty: int, side: str) -> dict:
    """Deterministic NSE equity intraday (MIS) statutory + discount brokerage estimate."""
    if qty <= 0 or entry <= 0 or exit_price <= 0:
        return dict(statutory=0.0, withBrokerage=0.0, breakevenBps=0.0)
    buy_val = entry * qty if side == "buy" else exit_price * qty
    sell_val = exit_price * qty if side == "buy" else entry * qty
    turnover = buy_val + sell_val
    stt = sell_val * 0.00025
    exchange = turnover * 0.0000297
    sebi = turnover * 0.000001
    stamp = buy_val * 0.00003
    brok_buy = min(20.0, buy_val * 0.001)
    brok_sell = min(20.0, sell_val * 0.001)
    brokerage = brok_buy + brok_sell
    gst_stat = (exchange + sebi) * 0.18
    gst_all = (brokerage + exchange + sebi) * 0.18
    statutory = round(stt + exchange + sebi + stamp + gst_stat, 2)
    with_brok = round(stt + exchange + sebi + stamp + brokerage + gst_all, 2)
    notional = entry * qty
    breakeven_bps = round(10000 * with_brok / notional, 1) if notional > 0 else 0.0
    return dict(
        statutory=statutory,
        withBrokerage=with_brok,
        breakevenBps=breakeven_bps,
    )


def compute_breadth(rows: list[dict]) -> dict:
    """Compute real NSE cash market breadth from usable EQ quotes in the current sweep."""
    advances = declines = unchanged = above_vwap = vwap_total = 0
    pcts = []
    for q in rows:
        if q.get("series") != "EQ" or q.get("pct") is None:
            continue
        price, vol = q.get("price"), q.get("volume")
        if not price or not vol or vol <= 0:
            continue
        pct = float(q["pct"])
        pcts.append(pct)
        if pct > 0:
            advances += 1
        elif pct < 0:
            declines += 1
        else:
            unchanged += 1
        avg = q.get("average")
        if avg and avg > 0:
            vwap_total += 1
            if price > avg:
                above_vwap += 1
    total = advances + declines + unchanged
    if total < 20:
        return dict(
            total=total,
            advances=advances,
            declines=declines,
            unchanged=unchanged,
            advanceRatio=None,
            aboveVwapPct=None,
            medianPct=None,
            regime="Insufficient breadth",
        )
    adv_ratio = advances / total
    vwap_pct = (100 * above_vwap / vwap_total) if vwap_total else None
    med = round(median(pcts), 2) if pcts else None
    if adv_ratio >= 0.60 and (vwap_pct is None or vwap_pct >= 55):
        regime = "Risk-on"
    elif adv_ratio <= 0.40 and (vwap_pct is None or vwap_pct <= 45):
        regime = "Risk-off"
    else:
        regime = "Mixed"
    return dict(
        total=total,
        advances=advances,
        declines=declines,
        unchanged=unchanged,
        advanceRatio=round(adv_ratio, 3),
        aboveVwapPct=round(vwap_pct, 1) if vwap_pct is not None else None,
        medianPct=med,
        regime=regime,
    )


def _conviction_label(score: float, warnings: list[str], regime_aligned: bool | None) -> str:
    if regime_aligned is False or len(warnings) >= 2 or score < 55:
        return "Low"
    if score >= 75 and not warnings:
        return "High"
    return "Moderate"


def _apply_context(row: dict, breadth: dict, mode: str = "intraday", now: datetime | None = None) -> None:
    plan = row.get("plan")
    if not plan:
        return
    side = plan["side"]
    direction = 1 if side == "buy" else -1
    warnings = []
    adj = 0.0

    # 1. Market regime alignment (only when sweep has meaningful breadth >= 50 stocks)
    regime = breadth.get("regime")
    regime_aligned = None
    if breadth.get("total", 0) >= 50 and regime in ("Risk-on", "Risk-off"):
        regime_aligned = (side == "buy" and regime == "Risk-on") or (
            side == "sell" and regime == "Risk-off"
        )
        if regime_aligned:
            adj += 4.0
        else:
            adj -= 6.0
            warnings.append(f"Counter-trend ({regime} breadth)")

    # 2. Order-book depth imbalance ONLY during live intraday hours with real two-sided depth
    # (prevents fake ±100% imbalance after market close when one side empties out!)
    imb = row.get("imbalance")
    b_qty = row.get("buyQty") or 0
    s_qty = row.get("sellQty") or 0
    live_depth_ok = mode == "intraday" and min(b_qty, s_qty) >= 100
    if not live_depth_ok and mode != "intraday":
        row["imbalance"] = None
    elif live_depth_ok and imb is not None:
        if imb * direction >= 0.25:
            adj += 4.0
        elif imb * direction <= -0.35:
            adj -= 5.0
            warnings.append("Opposing order-book depth")

    # 3. Gap & intraday range overextension flags
    gap_pct = row.get("gapPct")
    if gap_pct is not None and abs(gap_pct) >= 4.0 and gap_pct * direction > 0:
        adj -= 4.0
        warnings.append(f"Large opening gap ({gap_pct:+.1f}%)")
    range_open = row.get("rangePctOfOpen")
    if range_open is not None and range_open >= 6.0:
        adj -= 4.0
        warnings.append(f"Extended range ({range_open:.1f}% of open)")

    # 4. Real Indian MIS charges, net R:R, and breakeven win rate
    est = estimate_mis_charges(plan["entry"], plan["target"], plan["quantity"], side)
    plan["estCharges"] = est
    net_gain_real = max(0.0, plan["gain"] + plan["cost"] - est["withBrokerage"])
    loss_real = max(0.01, plan["loss"] - plan["cost"] + est["withBrokerage"])
    plan["netRR"] = round(net_gain_real / loss_real, 2) if net_gain_real > 0 else 0.0
    plan["breakevenWinRatePct"] = (
        round(100.0 / (1.0 + plan["netRR"]), 1) if plan["netRR"] > 0 else None
    )
    if plan["gain"] > 0 and est["withBrokerage"] > 0.5 * plan["gain"]:
        adj -= 6.0
        warnings.append(
            f"High fee drag (₹{est['withBrokerage']:.0f} est. vs ₹{plan['gain']:.0f} gain)"
        )
    elif est["breakevenBps"] > 25:
        warnings.append(f"Small order: ~{est['breakevenBps']:.0f} bps breakeven w/ brokerage")

    quality = max(0.0, min(100.0, abs(row["score"]) + adj))
    if len(warnings) >= 2:
        quality = min(quality, 79.0)
    elif len(warnings) == 1:
        quality = min(quality, 89.0)
    row["qualityScore"] = round(quality, 1)
    row["regimeAligned"] = regime_aligned
    row["warnings"] = warnings
    row["conviction"] = _conviction_label(row["qualityScore"], warnings, regime_aligned)


def screen(row, quote, budget, mode, history, now):
    """Replace the provisional breakout with a costed, executable research plan."""
    p = row["plan"]
    def skip(reason):
        row.pop("plan", None)
        row.update(reason=reason, conviction="Watch only")
    if not history:
        return skip("Waiting for clean daily history (60+ sessions)")
    if row["conviction"] == "Low" or row["qualityScore"] < 65:
        return skip("Low quality or counter-trend setup")
    if row["warnings"] and any("Opposing" in w for w in row["warnings"]):
        return skip("Opposing order book")
    side = p["side"]
    entry, stop = p["entry"], p["stop"]
    minutes = 360 if mode=="preview" else 915-now.hour*60-now.minute
    result = room.day_target(entry, stop, side, row["high"], row["low"], row["open"],
                             int(quote["tickPaise"]), history, minutes,
                             quote["ceiling" if side=="buy" else "floor"])
    if not result:
        return skip("Insufficient space before range or price limit")
    target, reason = result
    lot = int(row["lot"])
    # The user allowance is a floor for all-in friction. Include the observed spread.
    def amounts(qty):
        win = estimate_mis_charges(entry, target, qty, side)
        loss = estimate_mis_charges(entry, stop, qty, side)
        friction = max(budget.cost/10000*entry*qty, max(win["withBrokerage"],loss["withBrokerage"])
                       + (row.get("spread") or 0)/100*entry*qty)
        cost = math.ceil(friction*100)/100
        return win, cost, round(qty*abs(entry-stop)+cost,2), round(qty*abs(target-entry)-cost,2)
    lo, hi = 0, p["quantity"]//lot
    while lo<hi:
        mid = (lo+hi+1)//2
        _, cost, loss, _ = amounts(mid*lot)
        if loss<=budget.limit(budget.risk)/100 and round(mid*lot*entry+cost,2)<=budget.limit(budget.allocation)/100:
            lo=mid
        else:
            hi=mid-1
    if not lo:
        return skip("No lot fits after costs")
    qty = lo*lot
    est, cost, loss, gain = amounts(qty)
    if loss<=0 or gain<loss*room.DAY_RR:
        return skip("Less than 1.10 reward per unit risk after costs")
    p.update(quantity=qty, value=round(qty*entry,2), cost=cost, estCharges=est, loss=loss, gain=gain,
             target=target, netRR=round(gain/loss,2), breakevenWinRatePct=round(100*loss/(gain+loss),1),
             targetBasis=reason, minutesLeft=minutes, historyAsOf=history["asof"], version=room.VERSION)
    row["qualityScore"] = round(.9*row["qualityScore"]+5*min(2,gain/loss),2)
    row["conviction"] = _conviction_label(row["qualityScore"],row["warnings"],row["regimeAligned"])


def analyze(q, mode, day, now, budget, adaptive=False):
    result = dict(
        symbol=q["symbol"],
        series=q["series"],
        price=q["price"],
        trade=q["trade"],
        score=None,
        pct=q["pct"],
        reason=None,
    )

    def skip(reason):
        result["reason"] = reason
        return result

    stamp = q["trade"]
    if not stamp or stamp > now.timestamp() + 5:
        return skip("Unverified trade time")
    traded = datetime.fromtimestamp(stamp, IST)
    if traded.date() != day or traded.hour * 60 + traded.minute < 555:
        return skip("No trade in reference session")
    if mode != "preview" and freshness(stamp, now) != "Recent":
        return skip("Stale trade")
    price = q["price"]
    high, low, op, avg, vol = (
        q.get(k) for k in ("high", "low", "open", "average", "volume")
    )
    if not all((high, low, op, avg, vol)) or vol <= 0 or q["pct"] is None:
        return skip("Missing prices or volume")
    if (
        not low <= min(op, price) <= max(op, price) <= high
        or high <= low
        or not low - 0.01 <= avg <= high + 0.01
    ):
        return skip("Unreliable trading range")
    # Same directional score for every usable quote, before eligibility or ranking.
    turnover = avg * vol
    move = 100 * (price / op - 1)
    premium = 100 * (price / avg - 1)
    location = (price - low) / (high - low)
    prev = q.get("previous")
    gap_pct = round(100 * (op / prev - 1), 2) if prev and prev > 0 else None
    range_pct_open = round(100 * (high - low) / op, 2) if op and op > 0 else None
    parts = [
        25 * clamp(q["pct"] / 3),
        20 * clamp(move / 2),
        20 * clamp(premium / 1.2),
        25 * (2 * location - 1),
    ]
    direction = 1 if sum(parts) >= 0 else -1
    score = round(sum(parts) + direction * 10 * clamp(turnover / 500_000_000), 1)
    result.update(
        score=score,
        qualityScore=abs(score),
        turnover=round(turnover),
        move=round(move, 2),
        premium=round(premium, 2),
        rangePct=round(location * 100, 1),
        gapPct=gap_pct,
        rangePctOfOpen=range_pct_open,
        imbalance=q.get("imbalance"),
        buyQty=q.get("buyQty"),
        sellQty=q.get("sellQty"),
    )
    if q["series"] != "EQ":
        return skip("Outside regular EQ series")
    if price < 20 or turnover < 50_000_000:
        return skip("Below price or turnover threshold")
    if abs(q["pct"]) >= 9.5 or (high - low) / price > 0.12:
        return skip("Extreme move or wide range")
    if (
        abs(score) < 55
        or any(x * direction <= 0 for x in parts)
        or abs(location - 0.5) < 0.20
    ):
        return skip("Weak or conflicting momentum")
    if mode == "opening":
        return skip("Building first five minutes")
    if mode == "closedEntries":
        return skip("Entry window closed")
    spread = None
    if mode == "intraday":
        if traded.hour * 60 + traded.minute < 560:
            return skip("Awaiting a trade after the opening range")
        bid, ask = q.get("bid"), q.get("ask")
        if not bid or not ask or ask <= bid or (ask - bid) / price > 0.002:
            return skip("Missing or wide spread")
        spread = round(100 * (ask - bid) / price, 3)
        if ask > high or bid < low:
            return skip("Book moved beyond range")
    plan, reason = size(q, "buy" if direction == 1 else "sell", budget, adaptive)
    if reason:
        return skip(reason)
    result.update(
        plan=plan,
        high=high,
        low=low,
        open=op,
        average=avg,
        spread=spread,
        volume=vol,
        tick=q["tickPaise"] / 100,
        lot=q["lot"],
    )
    return result


def _load_journal() -> list[dict]:
    try:
        if JOURNAL_PATH.exists():
            data = json.loads(JOURNAL_PATH.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return data
    except Exception:
        pass
    return []


def _save_journal(items: list[dict]) -> None:
    try:
        JOURNAL_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = JOURNAL_PATH.with_suffix(".tmp")
        tmp.write_text(
            json.dumps(items[-500:], indent=2, ensure_ascii=False), encoding="utf-8"
        )
        os.replace(tmp, JOURNAL_PATH)
    except Exception:
        pass


def _update_journal(rows: list[dict], session_day: str, mode: str, now: datetime, regime: str) -> None:
    """Record first-seen live intraday top setups and track outcomes without look-ahead."""
    if mode not in ("intraday", "closedEntries"):
        return
    quotes = {r["symbol"]: r for r in rows if r.get("price")}
    with _journal_lock:
        items = _load_journal()
        seen = {(x["session"], x["symbol"], x["side"]) for x in items}
        changed = False

        # Log top 5 buy + top 5 sell only during active intraday entry window
        if mode == "intraday":
            for side in ("buy", "sell"):
                picks = [r for r in rows if r.get("plan", {}).get("side") == side][:5]
                for r in picks:
                    key = (session_day, r["symbol"], side)
                    if key in seen:
                        continue
                    p = r["plan"]
                    items.append(
                        dict(
                            session=session_day,
                            symbol=r["symbol"],
                            side=side,
                            loggedAt=int(now.timestamp()),
                            scanPrice=r["price"],
                            entry=p["entry"],
                            stop=p["stop"],
                            target=p["target"],
                            score=r["score"],
                            quantity=p["quantity"],
                            version=p.get("version","baseline"),
                            targetBasis=p.get("targetBasis"),
                            qualityScore=r.get("qualityScore", abs(r["score"])),
                            regime=regime,
                            status="Pending trigger",
                            peak=r["price"],
                            trough=r["price"],
                            lastPrice=r["price"],
                            updatedAt=int(now.timestamp()),
                        )
                    )
                    seen.add(key)
                    changed = True

        # Update active signals for this session using verified snapshots
        now_mins = now.hour * 60 + now.minute
        past_square_off = mode == "closedEntries" and now_mins >= 915  # 15:15 IST
        for item in items:
            if item["session"] != session_day:
                continue
            if item["status"] in ("Hit target", "Hit stop", "Untriggered", "Closed (15:15)"):
                continue
            q = quotes.get(item["symbol"])
            if item.get("version")==room.VERSION:
                if mode=="closedEntries" and item["status"]=="Pending trigger":
                    item["status"]="Untriggered"
                    changed=True
                    continue
                ts=(q or {}).get("trade") or 0
                if not ts or ts>now.timestamp() or freshness(ts,now)!="Recent" or ts<=item.get("lastObserved",item["loggedAt"]):
                    continue
                if past_square_off and ts<now.replace(hour=15,minute=15,second=0,microsecond=0).timestamp():
                    continue
                item["lastObserved"]=ts
            if not q:
                if past_square_off and item["status"] == "Open":
                    item["status"] = "Closed (15:15)"
                    item["resolvedAt"] = int(now.timestamp())
                    changed = True
                elif mode == "closedEntries" and item["status"] == "Pending trigger":
                    item["status"] = "Untriggered"
                    changed = True
                continue
            price = q["price"]
            item["lastPrice"] = price
            item["peak"] = max(item.get("peak", price), price)
            item["trough"] = min(item.get("trough", price), price)
            item["updatedAt"] = int(now.timestamp())
            changed = True
            buy = item["side"] == "buy"
            if item["status"] == "Pending trigger":
                # Never open a new simulated trade after 15:00 IST entry cutoff!
                if mode == "closedEntries":
                    item["status"] = "Untriggered"
                    continue
                if (buy and price >= item["entry"]) or (not buy and price <= item["entry"]):
                    gap_slip = abs(price / item["entry"] - 1.0) if item["entry"] > 0 else 0.0
                    if gap_slip > 0.01:
                        item["status"] = "Untriggered"
                        item["note"] = "Skipped: gapped >1% past trigger"
                        continue
                    item["status"] = "Open"
                    if item.get("version")==room.VERSION:
                        d=1 if buy else -1
                        distance=d*(price-item["stop"])
                        if distance<=0 or d*(item["target"]-price)<distance:
                            item.update(status="Untriggered",note="Skipped: gap consumed remaining reward")
                            continue
                    item["fill"] = price
                    item["triggeredAt"] = int(now.timestamp())
            if item["status"] == "Open":
                if (buy and price <= item["stop"]) or (not buy and price >= item["stop"]):
                    item["status"] = "Hit stop"
                    item["resolvedAt"] = int(now.timestamp())
                elif (buy and price >= item["target"]) or (not buy and price <= item["target"]):
                    item["status"] = "Hit target"
                    item["resolvedAt"] = int(now.timestamp())
                elif past_square_off:
                    item["status"] = "Closed (15:15)"
                    item["resolvedAt"] = int(now.timestamp())

        for item in items:
            if item["session"]!=session_day or not item.get("fill") or "net" in item or not item.get("resolvedAt"):
                continue
            if item["updatedAt"]!=item["resolvedAt"]:
                item["note"]="Missing exit quote"
                continue
            qty=item["quantity"]
            gross=(item["lastPrice"]-item["fill"])*qty*(1 if item["side"]=="buy" else -1)
            fees=estimate_mis_charges(item["fill"],item["lastPrice"],qty,item["side"])["withBrokerage"]
            item.update(net=round(gross-fees,2),fees=fees)
            changed=True
        if changed:
            _save_journal(items)


def journal_summary(session_day: str | None = None) -> dict:
    with _journal_lock:
        items = _load_journal()
    targets = sum(x["status"] == "Hit target" for x in items)
    stops = sum(x["status"] == "Hit stop" for x in items)
    net_results=[x["net"] for x in items if x.get("version")==room.VERSION and x.get("net") is not None]
    resolved = len(net_results)
    today_items = [x for x in items if session_day and x["session"] == session_day]
    return dict(
        totalLogged=len(items),
        todayLogged=len(today_items),
        open=sum(x["status"] == "Open" for x in items),
        pending=sum(x["status"] == "Pending trigger" for x in items),
        hitTarget=targets,
        hitStop=stops,
        closedCutoff=sum(x["status"] == "Closed (15:15)" for x in items),
        untriggered=sum(x["status"] == "Untriggered" for x in items),
        resolved=resolved,
        winRate=round(100 * sum(x>0 for x in net_results) / resolved, 1) if resolved >= 10 else None,
        note="Snapshot tracking can miss brief intrabar touches. Entries close at 15:00 IST; open positions square off at 15:15 IST. Adaptive win rate includes estimated fees and timed exits after 10 priced outcomes. Unpriced exits are excluded.",
        recent=list(reversed(items[-20:])),
    )


def _compute_daily_context(bars: list[dict], live_q: dict | None, now: datetime) -> dict:
    if len(bars) < 21:
        raise HTTPException(422, f"Need at least 21 daily sessions; got {len(bars)}.")
    # Exclude today's incomplete session bar if Upstox included it
    today_str = now.date().isoformat()
    completed = [b for b in bars if str(b["time"])[:10] < today_str]
    if len(completed) < 20:
        completed = bars[:-1]
    if len(completed) < 20:
        raise HTTPException(422, "Insufficient completed daily sessions for context.")
    last20 = completed[-20:]
    # Strictly exclude the evaluated session from the baseline average
    prior_vols = [b["volume"] for b in (completed[-21:-1] if len(completed) >= 21 else completed[:-1])]
    avg_vol20 = sum(prior_vols) / len(prior_vols) if prior_vols else 0.0
    # Wilder 14-day ATR on completed sessions
    trs = []
    for i in range(1, len(completed)):
        cur, prev = completed[i], completed[i - 1]
        trs.append(
            max(
                cur["high"] - cur["low"],
                abs(cur["high"] - prev["close"]),
                abs(cur["low"] - prev["close"]),
            )
        )
    if len(trs) < 14:
        raise HTTPException(422, "Insufficient sessions for 14-day ATR.")
    atr = sum(trs[:14]) / 14
    for tr in trs[14:]:
        atr += (tr - atr) / 14
    # 20-day EMA on completed closes
    alpha = 2 / 21
    ema20 = completed[0]["close"]
    for b in completed[1:]:
        ema20 += alpha * (b["close"] - ema20)
    high20 = max(b["high"] for b in last20)
    low20 = min(b["low"] for b in last20)
    ref_close = completed[-1]["close"]

    rvol = None
    atr_used = None
    dist_high20 = None
    dist_low20 = None
    daily_trend = None
    if live_q:
        price = live_q.get("price")
        vol = live_q.get("volume")
        high = live_q.get("high")
        low = live_q.get("low")
        if avg_vol20 > 0 and vol and vol > 0:
            if market_hours(now):
                elapsed = max(5.0, (now.hour * 60 + now.minute) - 555.0)
                pace = min(1.0, elapsed / 375.0)
                projected_vol = vol / pace
                rvol = round(projected_vol / avg_vol20, 2)
            else:
                rvol = round(vol / avg_vol20, 2)
        if atr > 0 and high and low and high >= low:
            atr_used = round((high - low) / atr, 2)
        if price and price > 0:
            dist_high20 = round(100 * (price / high20 - 1), 2)
            dist_low20 = round(100 * (price / low20 - 1), 2)
            daily_trend = "Above EMA20" if price >= ema20 else "Below EMA20"
    return dict(
        sessions=len(completed),
        avgVol20=round(avg_vol20),
        rvol=rvol,
        atr14=round(atr, 2),
        atrPct=round(100 * atr / ref_close, 2) if ref_close > 0 else None,
        atrUsed=atr_used,
        high20=round(high20, 2),
        low20=round(low20, 2),
        distHigh20Pct=dist_high20,
        distLow20Pct=dist_low20,
        ema20=round(ema20, 2),
        dailyTrend=daily_trend,
        asof=str(completed[-1]["time"])[:10],
    )


def report(snapshot, budget, now, *, adaptive=True):
    mode, day, boundary = session(now)
    completed = snapshot.get("completed")
    stale = bool(
        completed
        and (now.timestamp() - completed > 90 or completed > now.timestamp() + 5)
    )
    universe = snapshot["rows"]
    if mode!="preview":
        universe = [q for q in universe if freshness(q.get("trade"),now)=="Recent"]
    breadth = compute_breadth(universe) if not stale else dict(
        total=0, advances=0, declines=0, unchanged=0, advanceRatio=None, aboveVwapPct=None, medianPct=None, regime="Expired"
    )
    rows = []
    for q in snapshot["rows"]:
        if stale:
            rows.append(
                dict(
                    symbol=q["symbol"],
                    series=q["series"],
                    price=q["price"],
                    trade=q["trade"],
                    score=None,
                    pct=q["pct"],
                    reason="Expired scan",
                )
            )
        else:
            r = analyze(q, mode, day, now, budget, adaptive)
            _apply_context(r, breadth, mode, now)
            if adaptive and r.get("plan"):
                history = room.profile(r["symbol"],day.isoformat(),now.date().isoformat())
                screen(r,q,budget,mode,history,now)
            rows.append(r)
    missing = [r["symbol"] for r in rows if (r.get("reason") or "").startswith("Waiting for clean")]
    if missing and adaptive and mode=="intraday" and upstox.env_token():
        from . import swing_plans as sp
        sp.enricher.ensure_started(upstox.env_token(),now.date().isoformat(),missing)
    rows.sort(
        key=lambda x: (
            bool(x["reason"]),
            -(x.get("qualityScore") if x.get("plan") else abs(x["score"] or 0)),
            -abs(x["score"] or 0),
            -x.get("turnover", 0),
            x["symbol"],
        )
    )
    counts = Counter(r["reason"] for r in rows if r["reason"])
    ranks = {"buy": 0, "sell": 0}
    for r in rows:
        if not r["reason"]:
            side = r["plan"]["side"]
            ranks[side] += 1
            r["rank"] = ranks[side]
    if not stale and completed and adaptive:
        _update_journal(rows, day.isoformat(), mode, now, breadth["regime"])
    return dict(
        rows=rows,
        mode=mode,
        session=day.isoformat(),
        until=int(boundary.timestamp()),
        now=int(now.timestamp()),
        expired=stale,
        breadth=breadth,
        journal=journal_summary(day.isoformat()),
        counts=counts,
        ranks=ranks,
        scored=sum(r["score"] is not None for r in rows),
        total=snapshot["total"],
        processed=snapshot["processed"],
        busy=snapshot["busy"],
        completed=completed,
        error=snapshot.get("error"),
    )


@router.post("/plans")
def plans(budget: Budget, symbol: str | None = None):
    result = report(board.read(), budget, datetime.now(IST))
    if symbol:
        return {**{k:result[k] for k in ("mode","expired")},
                "rows":[r for r in result["rows"] if r["symbol"] == symbol]}
    return result


@router.get("/plan-context/{symbol}")
def plan_context(symbol: str = ApiPath(pattern=SYMBOL)):
    """On-demand Upstox V3 daily history context (20d RVOL, 14d ATR, 20d range, EMA20)."""
    token = upstox.env_token()
    if not token:
        raise HTTPException(401, "Upstox Analytics Token is required for daily context.")
    now = datetime.now(IST)
    cache_key = f"{symbol}:{now.date().isoformat()}"
    with _context_lock:
        hit = _context_cache.get(cache_key)
        if hit and time.monotonic() < hit[0]:
            cached = dict(hit[1])
            return cached
    hist = upstox.history_for(token, symbol, unit="days", interval=1, months=2)
    live_row = next((q for q in board.read().get("rows", []) if q["symbol"] == symbol), None)
    data = _compute_daily_context(hist["bars"], live_row, now)
    data["symbol"] = symbol
    data["source"] = "Upstox Historical V3"
    with _context_lock:
        if live_row is not None:
            _context_cache[cache_key] = (time.monotonic() + CONTEXT_TTL, data)
    return data


@router.get("/signal-journal")
def signal_journal():
    now = datetime.now(IST)
    _, day, _ = session(now)
    return journal_summary(day.isoformat())
