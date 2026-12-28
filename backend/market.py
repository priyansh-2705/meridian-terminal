"""Deterministic synthetic session. No network access and no live fallback."""

from datetime import datetime, timedelta, timezone
from functools import lru_cache
from math import sin, exp
from random import Random
from statistics import mean, pstdev
from typing import Protocol

IST = timezone(timedelta(hours=5, minutes=30))
OPEN = int(datetime(2025, 2, 18, 9, 15, tzinfo=IST).timestamp())
START = 265
LAST = 374
SOURCE = "Meridian synthetic feed"
# Symbol, display name, sector, previous session close, scenario drift.
UNIVERSE = [
    ("NIFTY", "NIFTY 50", "Index", 24215.8, 0.0082),
    ("SENSEX", "SENSEX", "Index", 79750.4, 0.0064),
    ("BANKNIFTY", "BANK NIFTY", "Index", 51312.6, 0.0105),
    ("INDIAVIX", "INDIA VIX", "Index", 14.38, -0.033),
    ("RELIANCE", "Reliance Industries", "Energy", 1295.5, 0.0135),
    ("HDFCBANK", "HDFC Bank", "Banking", 1783.6, 0.0084),
    ("INFY", "Infosys", "Technology", 1838.3, -0.0076),
    ("TCS", "Tata Consultancy Services", "Technology", 3971.4, 0.0062),
    ("ICICIBANK", "ICICI Bank", "Banking", 1260.3, 0.0142),
    ("TATAMOTORS", "Tata Motors", "Automobile", 674.5, -0.0081),
    ("BHARTIARTL", "Bharti Airtel", "Telecom", 1644.8, 0.0157),
    ("LT", "Larsen & Toubro", "Industrials", 3284.1, 0.0127),
    ("SBIN", "State Bank of India", "Banking", 748.4, 0.0098),
    ("SUNPHARMA", "Sun Pharmaceutical", "Healthcare", 1697.3, 0.0079),
    ("MARUTI", "Maruti Suzuki", "Automobile", 12137.5, 0.0108),
    ("ITC", "ITC Limited", "Consumer", 415.8, -0.0052),
    ("TATASTEEL", "Tata Steel", "Metals", 137.2, -0.0126),
    ("HINDUNILVR", "Hindustan Unilever", "Consumer", 2290.6, -0.0045),
    ("AMBUJACEM", "Ambuja Cements", "Materials", 503.7, 0.0113),
    ("ONGC", "Oil & Natural Gas Corp.", "Energy", 238.1, 0.0102),
    ("WIPRO", "Wipro", "Technology", 296.4, -0.007),
    ("AXISBANK", "Axis Bank", "Banking", 1006.8, 0.011),
    ("CIPLA", "Cipla", "Healthcare", 1440.1, 0.0051),
    ("JSWSTEEL", "JSW Steel", "Metals", 939.5, -0.009),
]
META = {r[0]: r for r in UNIVERSE}
EQUITIES = tuple(r[0] for r in UNIVERSE if r[2] != "Index")


class CandleProvider(Protocol):
    def history(self, symbol: str, cursor: int) -> list[dict]: ...


@lru_cache(maxsize=64)
def session(symbol: str) -> list[dict]:
    _, _, _, base, drift = META[symbol]
    rng = Random("meridian.session.3." + symbol)
    gap = (
        Random("meridian.open." + symbol).uniform(-0.012, 0.012)
        if symbol in EQUITIES
        else 0.0
    )
    last, noise = round(base * (1 + gap), 2), 0.0
    bars = []
    for i in range(LAST + 1):
        noise = noise * 0.94 + rng.gauss(0, 0.00033)
        path = (
            drift * (i / START)
            + 0.0017 * sin(i / 27)
            + 0.0011 * sin(i / 9.3)
            + noise
            + gap * exp(-i / 45)
        )
        close = round(base * (1 + path), 2)
        wick = base * rng.uniform(0.00010, 0.00048)
        bars.append(
            dict(
                time=OPEN + i * 60,
                open=last,
                high=round(max(close, last) + wick, 2),
                low=round(min(close, last) - wick, 2),
                close=close,
                volume=rng.randint(4000, 44000) * (3 if i % 27 == 0 else 1),
            )
        )
        last = close
    return bars


class ReplayProvider:
    def history(self, symbol: str, cursor: int) -> list[dict]:
        return session(symbol)[: cursor + 1]


provider: CandleProvider = ReplayProvider()


def aggregate(bars, minutes):
    result = []
    for i in range(0, len(bars), minutes):
        group = bars[i : i + minutes]
        result.append(
            dict(
                time=group[0]["time"],
                open=group[0]["open"],
                high=max(x["high"] for x in group),
                low=min(x["low"] for x in group),
                close=group[-1]["close"],
                volume=sum(x["volume"] for x in group),
            )
        )
    return result


def ema(values, period):
    value = values[0]
    output = []
    for item in values:
        value += 2 / (period + 1) * (item - value)
        output.append(value)
    return output


def metrics(bars):
    c = [b["close"] for b in bars]
    moves = [b - a for a, b in zip(c, c[1:])]
    gain = loss = atr = None
    tr = [
        max(
            b["high"] - b["low"],
            abs(b["high"] - c[max(i - 1, 0)]),
            abs(b["low"] - c[max(i - 1, 0)]),
        )
        for i, b in enumerate(bars)
    ]
    if len(moves) >= 14:
        gain, loss = (
            mean(max(x, 0) for x in moves[:14]),
            mean(max(-x, 0) for x in moves[:14]),
        )
        for x in moves[14:]:
            gain, loss = (13 * gain + max(x, 0)) / 14, (13 * loss + max(-x, 0)) / 14
        atr = mean(tr[:14])
        for x in tr[14:]:
            atr = (atr * 13 + x) / 14
    volume = sum(b["volume"] for b in bars)
    previous = bars[-21:-1] or bars
    sma = mean(c[-20:])
    return dict(
        sma=sma,
        ema=ema(c, 20)[-1],
        rsi=None
        if gain is None
        else (
            50
            if gain == loss == 0
            else 100
            if loss == 0
            else 100 - 100 / (1 + gain / loss)
        ),
        macd=ema(c, 12)[-1] - ema(c, 26)[-1],
        atr=atr or 0,
        volume=volume,
        vwap=sum((b["high"] + b["low"] + b["close"]) / 3 * b["volume"] for b in bars)
        / volume,
        rvol=bars[-1]["volume"] / mean(b["volume"] for b in previous),
        upper=sma + 2 * pstdev(c[-20:]),
        lower=sma - 2 * pstdev(c[-20:]),
        volatility=pstdev([b / a - 1 for a, b in zip(c[-21:], c[-20:])])
        if len(c) > 20
        else 0,
        resistance=max(b["high"] for b in previous),
        support=min(b["low"] for b in previous),
    )


@lru_cache(maxsize=512)
def quote(symbol, cursor):
    _, name, sector, base, _ = META[symbol]
    bars = provider.history(symbol, cursor)
    price = bars[-1]["close"]
    return dict(
        symbol=symbol,
        name=name,
        sector=sector,
        price=price,
        change=round(price - base, 2),
        pct=(price / base - 1) * 100,
        source=SOURCE,
        asof=bars[-1]["time"] + 60,
        freshness="Replay",
        exchange="BSE" if symbol == "SENSEX" else "NSE",
        spark=[b["close"] for b in bars[:: max(1, len(bars) // 36)]] + [price],
        **metrics(bars),
    )


def opportunity(q, equity=1_000_000, limits=None):
    direction = 1 if q["price"] >= q["vwap"] else -1
    factors = {
        "VWAP trend": 25,
        "MACD agreement": 20 if direction * q["macd"] > 0 else 0,
        "Session momentum": 20 if direction * q["pct"] > 0.4 else 0,
        "Relative volume": 25 if q["rvol"] >= 1.4 else 0,
        "RSI confirmation": 10
        if q["rsi"] and 45 < direction * (q["rsi"] - 50) + 50 < 72
        else 0,
    }
    score = sum(factors.values())
    valid = score >= 80 and factors["Relative volume"] > 0
    price = q["price"]
    distance = max(2 * q["atr"], price * 0.002)
    limits = limits or {"perTrade": 0.5, "perStock": 10}
    return dict(
        symbol=q["symbol"],
        score=score,
        bias=("Bullish" if direction == 1 else "Bearish") if valid else "No trade",
        factors=factors,
        entry=price,
        stop=round(price - direction * distance, 2),
        target=round(price + direction * distance * 2, 2),
        quantity=max(
            0,
            int(
                min(
                    equity * limits["perTrade"] / 100 / distance,
                    equity * limits["perStock"] / 100 / price,
                )
            ),
        ),
        condition="Recheck volume and VWAP at the next completed minute.",
        holding="Intraday",
        invalidation="A close across VWAP against the setup invalidates the thesis.",
        uncertainty="Single synthetic session. News, spread and execution quality are unconfirmed.",
    )
