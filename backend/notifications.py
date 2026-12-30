"""Opt-in Telegram delivery. Never include tokens or upstream error text in logs."""
import os
import queue
import threading
import time
import httpx

messages = queue.Queue(maxsize=100)
status = "Off"
started = False
lock = threading.Lock()


def enabled():
    return bool(os.getenv("MERIDIAN_TELEGRAM") == "1" and os.getenv("TELEGRAM_BOT_TOKEN")
                and os.getenv("TELEGRAM_CHAT_ID"))


def notify(message):
    global started, status
    if not enabled():
        return
    with lock:
        if not started:
            threading.Thread(target=_deliver, daemon=True, name="paper-notifications").start()
            started = True
    try:
        messages.put_nowait("Meridian · PAPER ONLY\n" + message)
    except queue.Full:
        status = "Queue full"


def _deliver():
    global status
    while True:
        message = messages.get()
        for delay in (0, 5, 20):
            time.sleep(delay)
            try:
                response = httpx.post(
                    "https://api.telegram.org/bot" + os.environ["TELEGRAM_BOT_TOKEN"] + "/sendMessage",
                    json={"chat_id": os.environ["TELEGRAM_CHAT_ID"], "text": message},
                    timeout=8, trust_env=False, follow_redirects=False)
                if response.is_success and response.json().get("ok"):
                    status = "Delivered"
                    break
            except Exception:
                pass
            status = "Delivery failed"
        messages.task_done()


def events(state, previous, now, trading_day):
    if not enabled():
        return []
    day = now.date().isoformat()
    changes = [m for m in state["activityLog"] if m not in previous and
               ("BUY (paper)" in m or "EXIT " in m)]
    if (trading_day and now.hour * 60 + now.minute >= 930
            and state.get("summarySent") != day):
        changes.append(f"{day} close · Last recorded equity ₹{state['equity']:,.2f} · "
                       f"Since inception {state['netReturnPct']:+.2f}% · "
                       f"{len(state['openPositions'])} open · "
                       f"Last market evaluation {state.get('lastMarketEvaluation','unavailable')}")
        state["summarySent"] = day
    return changes
