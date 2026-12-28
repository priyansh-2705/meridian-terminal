"""One read-only Upstox V3 LTPC stream shared by the visible terminal tabs."""

import json
import threading
import time
from datetime import datetime
from urllib.parse import urlsplit
from uuid import uuid4

from google.protobuf import descriptor_pb2, descriptor_pool, message_factory
from websockets.sync.client import connect

from . import market_check, upstox
from .market import IST
from .nse import positive
from .upstox_live import UNIVERSE_KEYS


def response_type():
    # Minimal compatible projection of the official MarketDataFeed.proto V3.
    # Unknown fields, including other feed modes, are skipped by Protobuf.
    proto = descriptor_pb2.FileDescriptorProto(name="ltpc.proto", syntax="proto3")
    field = descriptor_pb2.FieldDescriptorProto
    trade = proto.message_type.add(name="Trade")
    trade.field.add(name="price", number=1, type=field.TYPE_DOUBLE)
    trade.field.add(name="timestamp", number=2, type=field.TYPE_INT64)
    trade.field.add(name="previous", number=4, type=field.TYPE_DOUBLE)
    feed = proto.message_type.add(name="Feed")
    feed.field.add(name="trade", number=1, type=field.TYPE_MESSAGE, type_name=".Trade")
    entry = proto.message_type.add(name="Entry")
    entry.field.add(name="key", number=1, type=field.TYPE_STRING)
    entry.field.add(name="value", number=2, type=field.TYPE_MESSAGE, type_name=".Feed")
    response = proto.message_type.add(name="Response")
    response.field.add(
        name="feeds",
        number=2,
        type=field.TYPE_MESSAGE,
        type_name=".Entry",
        label=field.LABEL_REPEATED,
    )
    response.field.add(name="sent", number=3, type=field.TYPE_INT64)
    descriptor = descriptor_pool.DescriptorPool().Add(proto)
    return message_factory.GetMessageClass(descriptor.message_types_by_name["Response"])


Message = response_type()


def instruments(day):
    keys = {key: symbol for symbol, key in UNIVERSE_KEYS.items()}
    names = set(keys.values())
    for key, (symbol, _) in market_check.directory(day).items():
        if key not in keys and symbol not in names:
            keys[key] = symbol
            names.add(symbol)
    if len(keys) > 5000:
        raise ValueError("Stream subscription limit exceeded")
    return keys


def open_stream(token):
    data = upstox._get_json(
        upstox.BASE_V3 + "/feed/market-data-feed/authorize", token, "stream"
    )
    url = data["authorized_redirect_uri"]
    target = urlsplit(url)
    if (
        target.scheme != "wss"
        or not (target.hostname or "").endswith(".upstox.com")
        or target.username
        or target.port not in (None, 443)
    ):
        raise ValueError("Unexpected Upstox endpoint")
    return connect(
        url,
        proxy=None,
        open_timeout=10,
        close_timeout=2,
        max_size=4 * 1024 * 1024,
        ping_timeout=10,
    )


def subscribe(ws, keys):
    # Smaller binary requests avoid frame-size limits at the broker.
    instruments = list(keys)
    for start in range(0, len(keys), 500):
        request = dict(
            guid=uuid4().hex,
            method="sub",
            data=dict(mode="ltpc", instrumentKeys=instruments[start : start + 500]),
        )
        ws.send(json.dumps(request, separators=(",", ":")).encode())


def decode(frame, keys, now_ms):
    packet = Message.FromString(frame)
    if packet.sent and not -5000 <= now_ms - packet.sent <= 30000:
        return {}
    updates = {}
    for item in packet.feeds:
        symbol = keys.get(item.key)
        t = item.value.trade
        if not symbol or not positive(t.price):
            continue
        # Indices may only have the feed's publication time.
        ts = t.timestamp or (packet.sent if "_INDEX|" in item.key else 0)
        if ts < 946684800000 or ts > now_ms + 5000:
            continue
        updates[symbol] = (t.price, ts, positive(t.previous))
    return updates


class Prices:
    def __init__(self):
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.thread = None
        self.demand = 0
        self.ticks = {}
        self.last_data = 0
        self.status = "Connecting"

    def close(self):
        self.stop.set()
        with self.lock:
            self.ticks.clear()

    def read(self):
        now = datetime.now(IST)
        if not upstox.env_configured():
            return dict(state="Unconfigured", ticks={})
        if not market_check.market_hours(now):
            return dict(state="Outside session", ticks={})
        with self.lock:
            self.demand = time.monotonic()
            if self.thread is None or not self.thread.is_alive():
                self.stop.clear()
                self.status = "Connecting"
                self.thread = threading.Thread(
                    target=self.run, daemon=True, name="upstox-ltpc"
                )
                self.thread.start()
            if self.status == "Streaming" and self.demand - self.last_data > 10:
                return dict(state="Delayed", ticks={})
            return dict(
                state=self.status,
                ticks=self.ticks.copy() if self.status == "Streaming" else {},
            )

    def wanted(self):
        return (
            not self.stop.is_set()
            and time.monotonic() - self.demand < 30
            and market_check.market_hours()
        )

    def update(self, updates):
        with self.lock:
            for name, tick in updates.items():
                if name not in self.ticks or tick[1] >= self.ticks[name][1]:
                    self.ticks[name] = tick
            self.status = "Streaming"
            self.last_data = time.monotonic()

    def run(self):
        retry = 2
        while self.wanted():
            try:
                keys = instruments(datetime.now(IST).date())
                with open_stream(upstox.env_token()) as ws:
                    subscribe(ws, keys)
                    last = time.monotonic()
                    while self.wanted():
                        if time.monotonic() - last > 15:
                            raise TimeoutError
                        try:
                            frame = ws.recv(timeout=1)
                        except TimeoutError:
                            continue
                        updates = decode(frame, keys, int(time.time() * 1000))
                        if updates:
                            self.update(updates)
                            last = time.monotonic()
                            retry = 2
            except Exception:
                # Never print an exception containing the one-time socket URL.
                with self.lock:
                    self.status = "Reconnecting"
                    self.ticks.clear()
                if self.stop.wait(retry):
                    break
                retry = min(30, retry * 2)
        with self.lock:
            self.ticks.clear()
            self.status = "Idle"


prices = Prices()
