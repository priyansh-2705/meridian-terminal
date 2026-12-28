from statistics import mean
from .market import metrics

STRATEGIES = [
    "Moving average crossover",
    "Opening range breakout",
    "VWAP trend",
    "RSI mean reversion",
    "Volume breakout",
    "Momentum",
    "Range breakout",
    "Sector relative strength",
    "Gap continuation",
    "Custom rules",
]


def run(bars, cfg, context=None):
    """A signal on t can first enter on t+1. Conservative stop-first OHLC model."""
    cash = capital = cfg.capital
    peak = capital
    worst = 0.0
    trades, curve = [], []
    position = None
    start = max(cfg.slow, 15, int(len(bars) * 0.7) if cfg.holdout else 0)
    fee = cfg.fees / 10000
    slip = cfg.slippage / 10000
    for i in range(start, len(bars)):
        past = bars[:i]
        last = past[-1]["close"]
        b = bars[i]
        m = metrics(past)
        fast = mean(x["close"] for x in past[-cfg.fast :])
        slow = mean(x["close"] for x in past[-cfg.slow :])
        criteria = {
            "Above VWAP": last > m["vwap"],
            "Relative volume > 1.5": m["rvol"] > 1.5,
            "Positive MACD": m["macd"] > 0,
            "RSI below 35": m["rsi"] is not None and m["rsi"] < 35,
        }
        rules = [criteria[key] for key in cfg.rules]
        external = (context or {}).get(past[-1]["time"], {})
        previous = past[-cfg.slow - 1 : -1]
        prior_fast = mean(x["close"] for x in previous[-cfg.fast :])
        prior_slow = mean(x["close"] for x in previous)
        enter = {
            "Moving average crossover": fast > slow and prior_fast <= prior_slow,
            "Opening range breakout": last > max(x["high"] for x in bars[:15]),
            "VWAP trend": criteria["Above VWAP"] and m["macd"] > 0,
            "RSI mean reversion": criteria["RSI below 35"],
            "Volume breakout": m["rvol"] > 1.5 and last > m["resistance"],
            "Momentum": last > past[-cfg.fast]["close"] and fast > slow,
            "Range breakout": last > m["resistance"],
            "Sector relative strength": external.get("relative", 0) > 0.002
            and fast > slow,
            "Gap continuation": external.get("gap", 0) > 0.005
            and last > bars[0]["high"]
            and last > m["vwap"],
            "Custom rules": all(rules) if cfg.logic == "AND" else any(rules),
        }[cfg.strategy]
        opened_now = not position and enter
        if opened_now:
            entry = b["open"] * (1 + slip)
            qty = int(
                min(
                    cash * cfg.allocation / 100 / (entry * (1 + fee)),
                    past[-1]["volume"] * 0.05,
                )
            )
            if qty:
                cost = qty * entry * (1 + fee)
                cash -= cost
                position = dict(
                    entry=entry,
                    quantity=qty,
                    cost=cost,
                    opened=b["time"],
                    stop=entry * (1 - cfg.stop / 100),
                    target=entry * (1 + cfg.target / 100),
                )
        if position:
            p = position
            exit_price = None
            if b["open"] <= p["stop"]:
                exit_price, why = b["open"], "Gap stop"
            elif b["open"] >= p["target"]:
                exit_price, why = b["open"], "Gap target"
            elif (
                not opened_now
                and fast < slow
                and cfg.strategy == "Moving average crossover"
            ):
                exit_price, why = b["open"], "Reverse crossover"
            elif b["low"] <= p["stop"]:
                exit_price, why = p["stop"], "Stop"
            elif b["high"] >= p["target"]:
                exit_price, why = p["target"], "Target"
            elif i == len(bars) - 1:
                exit_price, why = b["close"], "End of sample"
            if exit_price is not None:
                exit_price *= 1 - slip
                proceeds = p["quantity"] * exit_price * (1 - fee)
                cash += proceeds
                trades.append(
                    {
                        **p,
                        "exit": exit_price,
                        "closed": b["time"],
                        "pnl": proceeds - p["cost"],
                        "reason": why,
                    }
                )
                position = None
        equity = cash + (position["quantity"] * b["close"] if position else 0)
        peak = max(peak, equity)
        worst = max(worst, 100 * (1 - equity / peak))
        curve.append(dict(time=b["time"], value=equity))
    wins = [t["pnl"] for t in trades if t["pnl"] > 0]
    losses = [t["pnl"] for t in trades if t["pnl"] < 0]
    return dict(
        totalReturn=(cash / capital - 1) * 100,
        drawdown=worst,
        trades=trades,
        curve=curve,
        winRate=100 * len(wins) / len(trades) if trades else None,
        ending=cash,
        profitFactor=sum(wins) / -sum(losses) if losses else None,
        averageWin=mean(wins) if wins else None,
        averageLoss=mean(losses) if losses else None,
        expectancy=mean(t["pnl"] for t in trades) if trades else None,
    )
