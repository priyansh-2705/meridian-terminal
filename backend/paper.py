from uuid import uuid4
from .market import session, OPEN, LAST, quote
from .risk import check, valuation


def fill(s, o, price):
    symbol = o["symbol"]
    qty = o["quantity"]
    value = round(price * 100) * qty
    fee = max(1, round(value * 0.0005))
    if o["side"] == "Buy":
        h = s["holdings"].setdefault(symbol, dict(quantity=0, cost=0, stop=o["stop"]))
        h.update(
            quantity=h["quantity"] + qty,
            cost=h["cost"] + value + fee,
            stop=max(h["stop"], o["stop"]),
        )
        if o.get("trailingPct"):
            h["trailingPct"] = o["trailingPct"]
        s["cash"] -= value + fee
    else:
        h = s["holdings"][symbol]
        cost = round(h["cost"] * qty / h["quantity"])
        h.update(quantity=h["quantity"] - qty, cost=h["cost"] - cost)
        s["cash"] += value - fee
        s["realized"] += value - fee - cost
        if not h["quantity"]:
            del s["holdings"][symbol]
    o.update(
        status="Filled",
        fill=round(price, 2),
        fee=fee / 100,
        filledAt=OPEN + (s["cursor"] + 1) * 60,
    )


def submit(s, o):
    if any(x["id"] == o["id"] for x in s["orders"]):
        old = next(x for x in s["orders"] if x["id"] == o["id"])
        if any(old.get(k) != v for k, v in o.items()):
            raise ValueError("Order ID already used with different parameters")
        return old
    if s["cursor"] >= LAST:
        raise ValueError("Replay complete. Reset to start another session.")
    if any(
        x["status"] == "Pending" and x["symbol"] == o["symbol"] for x in s["orders"]
    ):
        raise ValueError("An order is already pending for this instrument")
    bar = session(o["symbol"])[s["cursor"]]
    reference = o["trigger"] if o["kind"] != "Market" else bar["close"]
    reason = check(s, o, reference, o["quantity"], bar)
    o.update(
        status="Rejected" if reason else "Pending",
        reason=reason,
        submittedAt=bar["time"] + 60,
    )
    s["orders"].append(o)
    return o


def advance(s):
    if s["cursor"] >= LAST:
        return
    history = s.setdefault("performance", [])
    if not history:
        record_performance(s)
    s["cursor"] += 1
    for o in list(s["orders"]):
        if o["status"] != "Pending":
            continue
        b = session(o["symbol"])[s["cursor"]]
        buy = o["side"] == "Buy"
        price = b["open"] * (1.0002 if buy else 0.9998)
        if o["kind"] == "Limit":
            if b["low"] > o["trigger"] if buy else b["high"] < o["trigger"]:
                continue
            price = min(price, o["trigger"]) if buy else max(price, o["trigger"])
        elif o["kind"] == "Stop":
            if b["high"] < o["trigger"] if buy else b["low"] > o["trigger"]:
                continue
            price = (
                max(b["open"], o["trigger"]) * 1.0002
                if buy
                else min(b["open"], o["trigger"]) * 0.9998
            )
        # At the open, only the previous bar's liquidity and portfolio marks are observable.
        prior = session(o["symbol"])[s["cursor"] - 1]
        reason = check(
            s, o, round(price, 2), o["quantity"], prior, mark_cursor=s["cursor"] - 1
        )
        if reason:
            o.update(status="Rejected", reason=reason)
        else:
            fill(s, o, price)
    for symbol, h in list(s["holdings"].items()):
        b = session(symbol)[s["cursor"]]
        if h["stop"] and b["low"] <= h["stop"]:
            o = dict(
                id=str(uuid4()),
                symbol=symbol,
                side="Sell",
                kind="Protective stop",
                quantity=h["quantity"],
                stop=0,
                trigger=h["stop"],
                submittedAt=b["time"],
                reason=None,
            )
            fill(s, o, min(b["open"], h["stop"]) * 0.9998)
            s["orders"].append(o)
        elif h.get("trailingPct"):
            # New trailing level becomes effective on the following bar.
            h["stop"] = max(
                h["stop"], round(b["high"] * (1 - h["trailingPct"] / 100), 2)
            )
    for a in s["alerts"]:
        if a["fired"]:
            continue
        q = quote(a["symbol"], s["cursor"])
        v = q[a["field"]]
        if v >= a["value"] if a["direction"] == "Above" else v <= a["value"]:
            a.update(fired=True, at=q["asof"])
    s["peak"] = max(s["peak"], round(valuation(s)["equity"] * 100))
    record_performance(s)
    if s["cursor"] == LAST:
        for o in s["orders"]:
            if o["status"] == "Pending":
                o.update(status="Expired", reason="Replay session ended")


def record_performance(s):
    p = valuation(s)
    s.setdefault("performance", []).append(
        dict(
            time=OPEN + (s["cursor"] + 1) * 60,
            equity=p["equity"],
            pnl=p["realized"] + p["unrealized"],
            benchmark=quote("NIFTY", s["cursor"])["price"],
            capital=p["capital"],
        )
    )
