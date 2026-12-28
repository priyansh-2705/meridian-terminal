"""Consistent, timestamped local backup. Run from the project root."""

import os
import shutil
import sqlite3
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy.engine import make_url


def backup():
    root = Path(__file__).resolve().parents[1]
    load_dotenv(root / ".env")
    url = make_url(
        os.getenv("DATABASE_URL", "sqlite:///" + (root / "terminal.db").as_posix())
    )
    directory = root / "backups"
    directory.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    if url.get_backend_name() == "sqlite":
        source = Path(url.database).resolve()
        if not source.is_file():
            raise SystemExit("No ledger file exists")
        target = directory / (stamp + ".db")
        with (
            sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as db,
            sqlite3.connect(target) as dest,
        ):
            db.backup(dest)
            if dest.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise RuntimeError("Integrity check failed")
    else:
        pg = shutil.which("pg_dump")
        if not pg:
            raise SystemExit(
                "Install the PostgreSQL client tools to create a database backup"
            )
        target = directory / (stamp + ".dump")
        subprocess.run(
            [pg, "--format=custom", "--file", str(target)],
            env={
                **os.environ,
                "PGHOST": url.host or "localhost",
                "PGPORT": str(url.port or 5432),
                "PGDATABASE": url.database,
                "PGUSER": url.username or "",
                "PGPASSWORD": url.password or "",
            },
            check=True,
        )
    print(target)


if __name__ == "__main__":
    backup()
