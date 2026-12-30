"""Research constraints, not probability forecasts. Prices in rupees."""
import math
from datetime import date
from functools import lru_cache
from statistics import median

VERSION = "room-v2"
DAY_RR = 1.1
SWING_RR = 1.25


def inward(price, tick, direction=1):
    units = direction * math.floor(direction * price * 100 / tick + 1e-8)
    return round(units * tick / 100, 2)


def day_profile(bars, session):
    # Do not include a partial or completed candle for the replayed session.
    bars = [b for b in bars if str(b["time"])[:10] < session][-250:]
    if len(bars) < 60:
        return None
    if (date.fromisoformat(session) - date.fromisoformat(bars[-1]["time"][:10])).days > 7:
        return None
    recent = bars[-61:]
    if any(abs(b["close"]/a["close"]-1) > .22 for a,b in zip(recent,recent[1:])):
        return None
    ranges = sorted((b["high"]-b["low"])/b["open"] for b in recent[1:])
    return dict(typical=median(ranges), upper=ranges[44],
                highs=[max(b["high"] for b in bars[-n:]) for n in (20,60,250)],
                lows=[min(b["low"] for b in bars[-n:]) for n in (20,60,250)],
                sessions=len(bars), asof=bars[-1]["time"][:10])


@lru_cache(maxsize=4096)
def _read(path, stamp, session):
    import json
    from .swing_plans import _sanitize_bars
    return day_profile(_sanitize_bars(json.loads(path.read_text(encoding="utf8"))), session)


def profile(symbol, session, day_key):
    from .swing_plans import _cache_file
    from .nse import SYMBOL
    import re
    if not re.fullmatch(SYMBOL, symbol):
        return None
    for day in dict.fromkeys((day_key, session)):
        path = _cache_file(symbol, day)
        try:
            return _read(path, path.stat().st_mtime_ns, session)
        except (OSError, ValueError, KeyError, TypeError, ArithmeticError):
            continue
    return None


def day_target(entry, stop, side, high, low, opening, tick, history, minutes, band):
    d = 1 if side=="buy" else -1
    if not history or minutes <= 0:
        return None
    # Bound the extension by both the remaining clock and unused daily range.
    room = {
        "Time left": .65*entry*history["typical"]*math.sqrt(min(minutes,360)/360),
        "Remaining range": opening*history["upper"] - (high-low) - tick/100,
        "Price band": d*(band-entry)-tick/100,
        "Risk ceiling": 2*abs(entry-stop),
    }
    levels = history["highs" if d==1 else "lows"]
    for label, level in zip(("20-session level","60-session level","Annual range"),levels):
        if d*(level-entry) >= 0:
            room[label] = d*(level-entry)-tick/100
    if d*(entry-levels[-1]) > 0:
        # A proposed trigger alone is not evidence of an annual breakout.
        if d*((high if d==1 else low)-levels[-1]) <= 0:
            return None
        room["New extreme"] = .25*entry*history["typical"]
    reason = min(room, key=room.get)
    target = inward(entry+d*room[reason],tick,d)
    if d*(target-entry) < 2*tick/100-1e-8 or target<=0:
        return None
    return target, reason


def swing_target(bars, entry, distance, days, atr, tick=1):
    """Only pass bars completed BEFORE entry. Use historical highs over equal horizons."""
    if len(bars)<30 or not 0<distance<entry or days<1:
        return None
    bounds = {"Risk ceiling": 2*distance, "Horizon volatility": atr*math.sqrt(days)}
    # Rolling favourable excursions overlap, so this is a limit, not a hit rate.
    if len(bars)>=days+30:
        moves = []
        for i in range(max(0,len(bars)-days-119),len(bars)-days+1):
            moves.append(max(x["high"] for x in bars[i:i+days])/bars[i]["open"]-1)
        bounds["Historical upside"] = entry*sorted(moves)[int(.75*(len(moves)-1))]
    for n in (20,60,250):
        level=max(x["high"] for x in bars[-n:])
        if level>=entry:
            bounds[f"{n}-session resistance"]=level-entry-tick/100
    reason=min(bounds,key=bounds.get)
    target=inward(entry+bounds[reason],tick)
    return (target,reason) if target>entry else None
