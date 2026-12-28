"""Rankings frozen at the open. Confirmation reads completed replay bars only."""

from functools import lru_cache
from random import Random
from statistics import mean
from . import market


@lru_cache(maxsize=32)
def previous_session(symbol):
    base = market.META[symbol][3]
    rng = Random("meridian.previous." + symbol)
    prices = [base]
    for _ in range(375):
        prices.append(round(prices[-1] / (1 + rng.gauss(0.000004, 0.00046)), 2))
    prices.reverse()
    return [
        dict(
            open=o,
            close=c,
            high=round(max(o, c) * 1.0003, 2),
            low=round(min(o, c) * 0.9997, 2),
            volume=rng.randint(10000, 45000),
            time=market.OPEN - 86400 + i * 60,
        )
        for i, (o, c) in enumerate(zip(prices, prices[1:]))
    ]


def report(cursor):
    rows = []
    for symbol in market.EQUITIES:
        prior = previous_session(symbol)
        high = max(b["high"] for b in prior)
        low = min(b["low"] for b in prior)
        close = prior[-1]["close"]
        strength = (close - low) / (high - low)
        if 0.30 < strength < 0.70:
            continue
        bull = strength >= 0.70
        level = high if bull else low
        crossed = invalidated = None
        today = market.provider.history(symbol, cursor)
        for i, b in enumerate(today):
            if i < 20:
                continue
            if crossed is None and (b["close"] > level if bull else b["close"] < level):
                if b["volume"] >= 1.5 * mean(x["volume"] for x in today[i - 20 : i]):
                    crossed = b["time"] + 60
            elif crossed and (b["close"] < level if bull else b["close"] > level):
                invalidated = b["time"] + 60
                break
        rows.append(
            dict(
                symbol=symbol,
                bias="Bullish" if bull else "Bearish",
                level=level,
                rangeRank=strength * 100,
                close=close,
                quality=round(abs(strength - 0.5) * 200, 1),
                confirmedAt=crossed,
                invalidatedAt=invalidated,
                status="Invalidated"
                if invalidated
                else "Confirmed"
                if crossed
                else "Watching",
            )
        )
    return dict(
        asof=market.OPEN,
        source=market.SOURCE,
        freshness="Replay",
        rows=sorted(rows, key=lambda r: -r["quality"]),
    )
