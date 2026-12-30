"""Manual simulation. No broker order adapter, no access to the auto ledger."""
import json
import logging
import math
import os
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import market_check, upstox_ticks
from .daily import deadline
from .market import IST
from .nse import SYMBOL
from .swing_plans import estimate_cnc_leg

router = APIRouter(prefix="/upstox/manual")
PATH = Path(__file__).resolve().parents[1] / "backups" / "manual-paper.json"
CAPITAL = 210000
lock = threading.Lock()
worker_error = None


class Order(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    symbol: str = Field(pattern=SYMBOL)
    product: Literal["Delivery","Intraday"]
    side: Literal["buy","sell"]
    kind: Literal["Market","Limit","Trigger"]
    qty: int = Field(strict=True, ge=1, le=10000000)
    price: float = Field(gt=0, le=100000000)
    stop: float | None = Field(default=None,gt=0,le=100000000)
    target: float | None = Field(default=None,gt=0,le=100000000)
    position: str | None = None
    request: str = Field(pattern=r"^[a-zA-Z0-9-]{8,80}$")


def load():
    if not PATH.exists():
        return dict(cash=CAPITAL,positions={},pending=[],history=[])
    data=json.loads(PATH.read_text(encoding="utf8"))
    if not all(k in data for k in ("cash","positions","pending","history")):
        raise RuntimeError("Manual ledger unavailable")
    return data


def save(book):
    PATH.parent.mkdir(parents=True,exist_ok=True)
    tmp=PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(book,allow_nan=False),encoding="utf8")
    os.replace(tmp,PATH)


def fee(product,side,value):
    if product=="Delivery":
        return round(estimate_cnc_leg(value,is_sell=side=="sell")["withBrokerage"],2)
    return round(value*(.00025 if side=="sell" else .00003)
                 +1.18*(value*.0000307+min(20,value*.001)),2)


def opposite(side):
    return "sell" if side=="buy" else "buy"


def estimate(o,price):
    value=round(price*o["qty"],2)
    charges=fee(o["product"],o["side"],value)
    return dict(value=value,fees=charges,required=0 if o.get("position") else round(value+charges,2))


def reserved(b):
    return round(sum(o["reserve"] for o in b["pending"]),2)


def available(b):
    return round(b["cash"]-reserved(b),2)


def quote_map(now):
    if not market_check.market_hours(now):
        return {}
    raw=upstox_ticks.prices.read()["ticks"]
    return {s:(v[0],v[1]/1000) for s,v in raw.items()
            if math.isfinite(v[0]) and v[0]>0 and 0<=now.timestamp()-v[1]/1000<=60
            and market_check.freshness(v[1]/1000,now)=="Recent"}


def summary(b,now,quotes):
    rows=[]
    equity=b["cash"]
    for s,p in b["positions"].items():
        price,ts=quotes.get(s,(p["mark"],p["trade"]))
        pnl=round((price-p["entry"])*p["qty"]*(1 if p["side"]=="buy" else -1),2)
        exit_fee=fee(p["product"],opposite(p["side"]),price*p["qty"])
        rows.append(dict(p,mark=price,trade=ts,fresh=s in quotes,pnl=round(pnl-p["fees"]-exit_fee,2)))
        equity+=p["entry"]*p["qty"]+pnl-exit_fee
    return dict(mode="PAPER ONLY",capital=CAPITAL,available=available(b),reserved=reserved(b),
        equity=round(equity,2),positions=rows,pending=b["pending"],history=b["history"][-300:][::-1],
        realized=round(sum(x.get("pnl",0) for x in b["history"]),2),
        session=market_check.market_hours(now),error=worker_error)


def check(ok,reason):
    if not ok:
        raise HTTPException(409,reason)


def levels(o,price):
    direction=1 if o["side"]=="buy" else -1
    return ((not o["stop"] or direction*(price-o["stop"])>0)
            and (not o["target"] or direction*(o["target"]-price)>0))


def audit(b,o,now,status,**kwargs):
    b["history"].append(dict(o,at=now.isoformat(),status=status,**kwargs))


def close(b,p,px,now,reason,order=None):
    qty=order["qty"] if order else p["qty"]
    s=p["symbol"]
    side=opposite(p["side"])
    cost=fee(p["product"],side,qty*px)
    initial=round(p["fees"]*qty/p["qty"],2)
    gross=(px-p["entry"])*qty*(1 if side=="sell" else -1)
    b["cash"]=round(b["cash"]+p["entry"]*qty+gross-cost,2)
    audit(b,order or dict(symbol=s,product=p["product"],side=side,qty=qty,
          kind="Market",request=uuid4().hex,position=p["id"]),now,reason,
          filled=px,fees=cost,pnl=round(gross-initial-cost,2))
    p["qty"]-=qty
    p["fees"]=round(p["fees"]-initial,2)
    if not p["qty"]:
        del b["positions"][s]
    for ticket in b["pending"][:]:
        if ticket["symbol"]==s:
            b["pending"].remove(ticket)
            audit(b,ticket,now,"Cancelled on exit")


def fill(b,o,now,px):
    if o["position"]:
        close(b,b["positions"][o["symbol"]],px,now,"Exited",o)
        return
    cost=estimate(o,px)
    check(levels(o,px),"Quote crossed your stop or target. Review the prices.")
    check(cost["required"]<=available(b),"Insufficient manual paper cash.")
    b["cash"]=round(b["cash"]-cost["required"],2)
    b["positions"][o["symbol"]]=dict(o,id=o["request"],entry=px,fees=cost["fees"],
        entered=now.isoformat(),mark=px,trade=now.timestamp())
    audit(b,o,now,"Filled",filled=px,fees=cost["fees"])


def eligible(o,px):
    delta=(px-o["price"])*(1 if o["side"]=="buy" else -1)
    return o["kind"]=="Market" or (delta<=0 if o["kind"]=="Limit" else delta>=0)


def step(b,now,quotes):
    today=now.date().isoformat()
    cutoff=now.hour*60+now.minute>=915
    for s,p in list(b["positions"].items()):
        if s not in quotes:
            continue
        px,ts=quotes[s]
        if ts<=p["trade"]:
            continue
        p.update(mark=px,trade=ts)
        d=1 if p["side"]=="buy" else -1
        if p["product"]=="Intraday" and (p["entered"][:10]<today or
                ts>=now.replace(hour=15,minute=15,second=0,microsecond=0).timestamp()):
            close(b,p,px,now,"Square-off" if p["entered"][:10]==today else "Late square-off")
        elif p["stop"] and (px-p["stop"])*d<=0:
            close(b,p,px,now,"Stop hit")
        elif p["target"] and (px-p["target"])*d>=0:
            close(b,p,px,now,"Target hit")
    for o in b["pending"][:]:
        if o["session"]<today or (o["session"]==today and
            (now.hour*60+now.minute>=930 or (cutoff and o["product"]=="Intraday"))):
            b["pending"].remove(o)
            audit(b,o,now,"Expired")
            continue
        tick=quotes.get(o["symbol"])
        if o["session"]!=today or not tick or tick[1]<=o["submitted"] or not eligible(o,tick[0]):
            continue
        b["pending"].remove(o)
        try:
            fill(b,o,now,tick[0])
        except HTTPException as exc:
            audit(b,o,now,"Rejected",reason=exc.detail)


def validate(b,o,now):
    p=b["positions"].get(o["symbol"])
    check(not any(x["symbol"]==o["symbol"] for x in b["pending"]),"Cancel the pending order first.")
    if o["position"]:
        check(p and p["id"]==o["position"] and p["product"]==o["product"] and
              o["side"]==opposite(p["side"]) and o["qty"]<=p["qty"],"Position changed. Review your holding.")
        check(not o["stop"] and not o["target"] and o["kind"]!="Trigger","Invalid exit settings.")
    else:
        check(not p,"Exit the existing manual position first.")
        check(o["side"]=="buy" or o["product"]=="Intraday","Delivery sales require a manual holding.")
        check(levels(o,o["price"]),"Stop and target must be on the correct sides of entry.")
    if o["product"]=="Intraday" and market_check.market_hours(now) and now.hour*60+now.minute>=915:
        check(bool(o["position"]) and o["kind"]=="Market","Intraday entries close at 3:15 PM IST.")
    cost=estimate(o,o["price"])
    if cost["required"]:
        check(cost["required"]<=available(b),"Insufficient manual paper cash.")
    return cost

def submit(b,o,now,quotes):
    cost=validate(b,o,now)
    current=quotes.get(o["symbol"])
    if current and o["position"]:
        check(current[1]>datetime.fromisoformat(b["positions"][o["symbol"]]["entered"]).timestamp(),
              "Waiting for a new trade after entry.")
    if o["kind"]=="Market":
        check(market_check.market_hours(now) and current,"Market orders need a fresh in-session price. Try a limit order.")
        check(abs(current[0]/o["price"]-1)<=.01,"Price moved more than 1%. Review again.")
    if current and eligible(o,current[0]):
        fill(b,o,now,current[0])
        return "Filled"
    today=now.date()
    session=deadline((today-timedelta(days=1)).isoformat()).date()
    if session==today and now.hour*60+now.minute>=930:
        session=deadline(today.isoformat()).date()
    b["pending"].append(dict(o,reserve=cost["required"],submitted=now.timestamp(),session=session.isoformat()))
    return "Pending"


@router.get("")
def account():
    with lock:
        now=datetime.now(IST)
        b=load()
        return summary(b,now,quote_map(now) if b["positions"] else {})


@router.post("/preview")
def preview(order:Order):
    with lock:
        b=load()
        o=order.model_dump()
        now=datetime.now(IST)
        return {**validate(b,o,now),"available":available(b),"session":market_check.market_hours(now)}


@router.post("/order")
def place(order:Order):
    # Resolve with the same NSE cash directory as the scanner. No broker writes.
    info,specs,_=market_check._catalogue(datetime.now(IST).date())
    key=next((k for k,(s,_) in info.items() if s==order.symbol),None)
    check(key,"Stock unavailable in the current NSE directory.")
    lot=int(specs.get(key,(None,1))[1] or 1)
    check(lot>0 and order.qty%lot==0,f"Quantity must be a multiple of {lot}.")
    with lock:
        now=datetime.now(IST)
        b=load()
        for item in reversed(b["history"]+b["pending"]):
            if item["request"]==order.request:
                return {"result":item.get("status","Pending")}
        quotes=quote_map(now)
        step(b,now,quotes)
        save(b)
        outcome=submit(b,order.model_dump(),now,quotes)
        save(b)
        return {"result":outcome}


@router.post("/cancel/{request}")
def cancel(request:str):
    with lock:
        b=load()
        now=datetime.now(IST)
        step(b,now,quote_map(now))
        save(b)
        item=next((x for x in b["pending"] if x["request"]==request),None)
        check(item,"Order already processed.")
        b["pending"].remove(item)
        audit(b,item,now,"Cancelled")
        save(b)
        return {"result":"Cancelled"}


def evaluate():
    with lock:
        b=load()
        if not b["pending"] and not b["positions"]:
            return
        now=datetime.now(IST)
        before=json.dumps(b)
        step(b,now,quote_map(now))
        if before!=json.dumps(b):
            save(b)


def run(stop):
    global worker_error
    while not stop.is_set():
        try:
            evaluate()
            worker_error=None
        except Exception as exc:
            worker_error=type(exc).__name__
            logging.error("Manual paper evaluation failed (%s)",worker_error)
        stop.wait(1 if market_check.market_hours() else 10)
