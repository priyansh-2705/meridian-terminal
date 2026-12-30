"""Single-use stream tickets, tick deltas and non-sensitive runtime diagnostics."""
import asyncio
from collections import deque
import os
import secrets
import time

from fastapi import WebSocketDisconnect
from . import upstox_ticks, paper_forward, notifications
from .market_check import board

tickets = {}
requests = deque(maxlen=200)


def issue():
    now = time.monotonic()
    for key in list(tickets):
        if tickets[key] < now:
            tickets.pop(key, None)
    if len(tickets) >= 100:
        tickets.pop(next(iter(tickets)))
    key = secrets.token_urlsafe(32)
    tickets[key] = now + 30
    return {"ticket":key}


def changes(previous, snapshot):
    ticks = snapshot["ticks"]
    reset = previous is None or previous["state"] != snapshot["state"] or not previous["ticks"].keys() <= ticks.keys()
    diff = ticks if reset else {s:v for s,v in ticks.items() if previous["ticks"].get(s) != v}
    return dict(state=snapshot["state"], ticks=diff, reset=reset)


async def delta_stream(ws, revision):
    await ws.accept()
    try:
        key = await asyncio.wait_for(ws.receive_text(), timeout=5)
        if tickets.pop(key, 0) <= time.monotonic():
            await ws.close(code=1008)
            return
        previous = last_revision = None
        check = sent = 0
        while True:
            now = time.monotonic()
            snapshot = upstox_ticks.prices.read()
            packet = changes(previous, snapshot)
            previous = snapshot
            if now >= check:
                check = now + 1
                current = await asyncio.to_thread(revision)
                if current != last_revision:
                    packet["revision"] = current
                    last_revision = current
            if packet["reset"] or packet["ticks"] or "revision" in packet or now-sent >= 5:
                await ws.send_json(packet)
                sent = now
            await asyncio.sleep(.25 if snapshot["state"] == "Streaming" else 1)
    except (WebSocketDisconnect, RuntimeError, OSError, asyncio.TimeoutError):
        return


def health():
    prices = upstox_ticks.prices
    with prices.lock:
        last = prices.last_data
        count = len(prices.ticks)
        trade = max((v[1] for v in prices.ticks.values()),default=None)
    trader = paper_forward.trader
    with board.lock:
        completed = board.result.get("completed")
        error = bool(board.result.get("error"))
    paper = {}
    try:
        paper = paper_forward.load_state()
        engine = "Paused" if not paper["enabled"] else (
            "Running" if trader._thread and trader._thread.is_alive() else "Stopped")
    except Exception:
        engine = "Ledger unavailable"
    logs = list(requests)
    durations = sorted(t for t,_ in logs)
    return dict(engine=engine, lastCheck=trader.last_success, lastMarket=paper.get("lastMarketEvaluation"),
        error=trader.last_error, evaluation=paper.get("evaluationStatus"), skipped=paper.get("skippedSymbols",[]),
        tickCount=count, lastTick=trade, feedAge=round(time.monotonic()-last,1) if last else None,
        boardAt=completed, boardError=error, samples=len(logs), failed=sum(code>=400 for _,code in logs),
        p95=durations[int(.95*(len(logs)-1))] if logs else None,
        alerts=(notifications.status if notifications.status!="Off" else "Ready") if notifications.enabled() else "Off")
