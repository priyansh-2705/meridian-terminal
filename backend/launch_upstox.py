"""Interactive launcher for a local read-only Upstox Analytics Token session."""

import os
import sys
import warnings
from getpass import GetPassWarning, getpass

import uvicorn


def prompt(label: str) -> str:
    value = getpass(f"Upstox {label} (hidden): ").strip()
    if value.lower().startswith("bearer "):
        value = value[7:].strip()
    if not value or not value.isascii() or not value.isprintable() or " " in value:
        raise SystemExit(f"Enter the complete {label} without spaces.")
    if "..." in value:
        raise SystemExit(
            f"Use the copy button beside the {label} to copy the full value."
        )
    return value


def main():
    if not sys.stdin.isatty():
        raise SystemExit("Use an interactive terminal to enter the Upstox Analytics Token.")
    warnings.simplefilter("error", GetPassWarning)
    try:
        os.environ["UPSTOX_ANALYTICS_TOKEN"] = prompt("Analytics Token")
    except (EOFError, GetPassWarning, KeyboardInterrupt):
        raise SystemExit("Upstox setup cancelled.") from None
    print("Upstox Analytics Token loaded (read-only). Starting Meridian...", flush=True)
    uvicorn.run(
        "backend.api:app", host="127.0.0.1", port=int(os.getenv("API_PORT", "8000"))
    )


if __name__ == "__main__":
    main()
