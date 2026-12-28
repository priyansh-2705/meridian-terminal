"""Interactive launcher for a local Groww quote session."""

import os
import sys
import warnings
from getpass import GetPassWarning, getpass

import uvicorn


def prompt(label):
    value = getpass(f"Groww {label} (hidden): ").strip()
    if not value or not value.isascii() or not value.isprintable() or " " in value:
        raise SystemExit(f"Enter the complete {label} without spaces.")
    if "..." in value:
        raise SystemExit(
            f"Use the copy button beside the {label} to copy the full value."
        )
    return value


def main():
    if not sys.stdin.isatty():
        raise SystemExit("Use an interactive terminal to enter Groww credentials.")
    warnings.simplefilter("error", GetPassWarning)
    try:
        if "--token" in sys.argv:
            os.environ["GROWW_ACCESS_TOKEN"] = prompt("daily access token")
            os.environ["GROWW_API_KEY"] = ""
            os.environ["GROWW_API_SECRET"] = ""
        else:
            key = prompt("API key")
            secret = prompt("API secret")
            if key == secret:
                raise SystemExit(
                    "The same value was entered twice. Copy the key and secret separately."
                )
            os.environ["GROWW_ACCESS_TOKEN"] = ""
            os.environ["GROWW_API_KEY"] = key
            os.environ["GROWW_API_SECRET"] = secret
    except (EOFError, GetPassWarning, KeyboardInterrupt):
        raise SystemExit("Groww setup cancelled.") from None
    print("Credentials entered. Starting Meridian...", flush=True)
    uvicorn.run(
        "backend.api:app", host="127.0.0.1", port=int(os.getenv("API_PORT", "8000"))
    )


if __name__ == "__main__":
    main()
