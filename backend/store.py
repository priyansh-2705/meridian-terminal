import json
import os
from pathlib import Path
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4
from sqlalchemy import create_engine, text
from dotenv import load_dotenv
from .market import START

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
engine = create_engine(
    os.getenv("DATABASE_URL", "sqlite:///" + (ROOT / "terminal.db").as_posix()),
    pool_pre_ping=True,
)


def initial():
    return dict(
        cursor=START,
        cash=100_000_000,
        capital=100_000_000,
        peak=100_000_000,
        realized=0,
        holdings={},
        orders=[],
        journal=[],
        alerts=[],
        events=[],
        articles=[],
        presets=[],
        performance=[],
        risk=dict(
            kill=False,
            perTrade=0.5,
            perStock=10,
            portfolio=75,
            sector=25,
            dailyLoss=2,
            drawdown=5,
        ),
        watchlist=[
            "RELIANCE",
            "HDFCBANK",
            "INFY",
            "TCS",
            "ICICIBANK",
            "TATAMOTORS",
            "BHARTIARTL",
        ],
        layout={"sectors": True, "feed": True},
    )


def migrate():
    script = (Path(__file__).parent / "migrations/001_terminal.sql").read_text()
    with engine.begin() as conn:
        for ddl in script.split(";"):
            if ddl.strip():
                conn.execute(text(ddl))
        conn.execute(
            text("INSERT INTO schema_version VALUES (1) ON CONFLICT DO NOTHING")
        )
        conn.execute(
            text("INSERT INTO terminal_state VALUES (1,:state) ON CONFLICT DO NOTHING"),
            {"state": json.dumps(initial())},
        )


def read():
    with engine.connect() as conn:
        return json.loads(
            conn.execute(
                text("SELECT payload FROM terminal_state WHERE id=1")
            ).scalar_one()
        )


@contextmanager
def update(action):
    with engine.begin() as conn:
        query = "SELECT payload FROM terminal_state WHERE id=1"
        if engine.dialect.name == "sqlite":
            conn.exec_driver_sql("BEGIN IMMEDIATE")
        else:
            query += " FOR UPDATE"
        data = json.loads(conn.execute(text(query)).scalar_one())
        yield data
        data["revision"] = data.get("revision", 0) + 1
        conn.execute(
            text("UPDATE terminal_state SET payload=:state WHERE id=1"),
            {"state": json.dumps(data, allow_nan=False)},
        )
        conn.execute(
            text("INSERT INTO audit_event VALUES (:id,:ts,:action,:detail)"),
            dict(
                id=str(uuid4()),
                ts=datetime.now(timezone.utc).isoformat(),
                action=action,
                detail=json.dumps(
                    {
                        "cursor": data["cursor"],
                        "revision": data["revision"],
                        "cash_paise": data["cash"],
                        "order_count": len(data["orders"]),
                        "recent_order": data["orders"][-1]
                        if data["orders"] and action.startswith("order.")
                        else None,
                        "risk": data["risk"] if action == "risk.configure" else None,
                    }
                ),
            ),
        )
    from .cache import publish_revision

    publish_revision(data["revision"])
