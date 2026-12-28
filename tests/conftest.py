"""Isolate pytest from real user credentials loaded via backend.store.load_dotenv."""

import pytest

SECRET_KEYS = (
    "GEMINI_API_KEY",
    "GROQ_API_KEY",
    "OPENAI_API_KEY",
    "UPSTOX_ANALYTICS_TOKEN",
    "GROWW_API_KEY",
    "GROWW_API_SECRET",
    "GROWW_ACCESS_TOKEN",
    "KITE_API_KEY",
    "KITE_ACCESS_TOKEN",
    "NEWS_FEED_URL",
    "NEWS_FEED_TOKEN",
)


@pytest.fixture(autouse=True)
def isolate_env(monkeypatch):
    for key in SECRET_KEYS:
        monkeypatch.delenv(key, raising=False)
