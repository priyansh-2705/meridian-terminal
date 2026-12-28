"""All paper entries pass this gate at submission and execution. Money in paise."""

from .market import META, quote


def valuation(s, cursor=None):
    rows = []
    for symbol, h in s["holdings"].items():
        price = quote(symbol, s["cursor"] if cursor is None else cursor)["price"]
        value = round(price * 100) * h["quantity"]
        rows.append(
            dict(
                symbol=symbol,
                sector=META[symbol][2],
                price=price,
                value=value / 100,
                pnl=(value - h["cost"]) / 100,
                average=h["cost"] / h["quantity"] / 100,
                **h,
            )
        )
    invested = sum(h["cost"] for h in s["holdings"].values())
    exposure = round(sum(row["value"] for row in rows) * 100)
    equity = s["cash"] + exposure
    return dict(
        cash=s["cash"] / 100,
        equity=equity / 100,
        exposure=exposure / 100,
        invested=invested / 100,
        unrealized=(exposure - invested) / 100,
        realized=s["realized"] / 100,
        positions=rows,
        capital=s["capital"] / 100,
        drawdown=max(0, (1 - equity / s["peak"]) * 100),
    )


def check(s, order, price, qty, bar, mark_cursor=None):
    symbol = order["symbol"]
    # Scenario price band, independent of actual exchange instrument band rules.
    base = META[symbol][3]
    if not base * 0.90 <= price <= base * 1.10:
        return "Outside the synthetic 10% price band"
    if qty > bar["volume"] * 0.05:
        return "Order exceeds simulated liquidity limit"
    if order["side"] == "Sell":
        if s["holdings"].get(symbol, {}).get("quantity", 0) < qty:
            return "Insufficient settled paper quantity"
        return None
    if s["risk"]["kill"]:
        return "Emergency stop is active"
    if not 0 < order["stop"] < price:
        return "Protective stop must be below entry"
    p = valuation(s, mark_cursor)
    equity = p["equity"]
    value = price * qty
    limits = s["risk"]
    if value * 1.0005 > p["cash"]:
        return "Insufficient virtual cash"
    if (price - order["stop"]) * qty > equity * limits["perTrade"] / 100:
        return "Trade risk limit exceeded"
    if p["capital"] - equity >= p["capital"] * limits["dailyLoss"] / 100:
        return "Daily loss limit reached"
    if p["drawdown"] >= limits["drawdown"]:
        return "Portfolio drawdown limit reached"
    if value + p["exposure"] > equity * limits["portfolio"] / 100:
        return "Portfolio exposure limit exceeded"
    stock = sum(h["value"] for h in p["positions"] if h["symbol"] == symbol)
    sector = sum(h["value"] for h in p["positions"] if h["sector"] == META[symbol][2])
    if value + stock > equity * limits["perStock"] / 100:
        return "Single-stock exposure limit exceeded"
    if value + sector > equity * limits["sector"] / 100:
        return "Sector exposure limit exceeded"
    if (
        symbol in s["holdings"]
        and price
        < s["holdings"][symbol]["cost"] / s["holdings"][symbol]["quantity"] / 100
    ):
        return "Adding to a losing position is disabled"
    return None
