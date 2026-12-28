"""Optional shared cache for immutable derived replay bars. Ledger is authoritative."""

import json
import os
import redis
from . import market

cache = (
    redis.Redis.from_url(
        os.environ["REDIS_URL"], socket_connect_timeout=0.3, socket_timeout=0.3
    )
    if os.getenv("REDIS_URL")
    else None
)


def publish_revision(revision):
    if cache:
        try:
            cache.publish("meridian.revisions", str(revision))
        except redis.RedisError:
            pass


def chart_bars(symbol, cursor, minutes):
    key = f"meridian:replay:v4:{symbol}:{cursor}:{minutes}"
    if cache:
        try:
            data = cache.get(key)
            if data:
                return json.loads(data)
        except redis.RedisError:
            pass
    bars = market.aggregate(market.provider.history(symbol, cursor), minutes)
    if cache:
        try:
            cache.setex(key, 3600, json.dumps(bars))
        except redis.RedisError:
            pass
    return bars
