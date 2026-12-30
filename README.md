See [Production, phone access, health and optional alerts](docs/OPERATIONS.md) for the current setup.

# Meridian — Quantitative Research & Paper-Trading Terminal (NSE/BSE)

A single-user, **strictly read-only** Indian equities (NSE/BSE) research, quantitative backtesting, and paper-trading terminal built with **Next.js 16**, **React**, **TypeScript**, **FastAPI**, **Python**, and **Upstox V2/V3 APIs**.

> **Important:** Real-money order execution is **completely disabled**. Meridian runs in read-only market-data / paper-trading mode only. Scores are rule-based diagnostics, not probabilities of profit or personalised financial advice.

---

## Screenshots

### Market Overview & Live Indices
![Meridian Market Overview](docs/screenshots/overview.png)

### Intraday Opportunities (`3,260` NSE cash instruments scanned)
![Meridian Intraday Opportunities](docs/screenshots/opportunities.png)

### Duration-Bracket Swing Plans (`5–15d`, Upstox V3 verified history)
![Meridian Swing Plans](docs/screenshots/swing-plans.png)

### Automated Forward Paper Portfolio (`Momentum + NIFTY 50 > EMA50`, virtual capital)
![Meridian Paper Portfolio](docs/screenshots/paper-trades.png)

---

## Highlights

- **Full NSE Cash Market Integration (Upstox V2/V3, free read-only Analytics Token)**
  - Tracks **~3,258** NSE cash instruments from Upstox's official directory, with batched quotes, bid/ask depth, order-book imbalance, price bands, and tick/lot precision.
  - Disk-cached **12-month daily OHLCV** across **2,467 / 2,469** regular NSE `EQ` stocks plus **8 benchmark & sector indices** (`NIFTY50`, `BANKNIFTY`, `NIFTYIT`, `NIFTYPHARMA`, `NIFTYAUTO`, `NIFTYMETAL`, `NIFTYFMCG`, `NIFTYENERGY`).
  - Live **WebSocket/tick streaming** in session and **zero-credential fallback** via official [NSE MCP](https://www.nseindia.in/nse-mcp) (delayed quotes & Bhavcopy EOD research) or deterministic synthetic replay.
- **Intraday Opportunities & Empirical 5-Minute Target Engine** (`market_plans.py`, `intraday_targets.py`)
  - Real-time NSE cash breakout/breakdown scanner (`09:20–15:00 IST`) with market-breadth regime detection (`Risk-on` / `Mixed` / `Risk-off`), live two-sided order-book imbalance, gap/extension warnings, and exact Indian **MIS** statutory + discount brokerage estimates.
  - **Square-root remaining-time volatility decay** producing **Conservative**, **Realistic**, and **Aggressive 2R** target tiers as closing approaches.
  - On-demand **Upstox V3 5-minute path simulator** (3 × 30-day chunks) measuring historical MFE/MAE quantiles (`p50 / p75 / p90`), stop-before-target hit rates, net R:R, and net **Expected Value (`EV ₹`)**.
  - Atomic **Forward Signal Journal** enforcing 15:00 IST entry cutoff and 15:15 IST square-off.
- **Duration-Bracket Swing Planner (Long-Only CNC)** (`swing_plans.py`)
  - Pick your holding horizon: **`2–5d`**, **`5–15d`**, **`20–45d`**, **`45–120d`**, or **Custom**.
  - Horizon-scaled Wilder ATR stops/targets, **fee-aware integer-paise sizing**, separate **Breakout** vs **Pullback zone** levels, target-feasibility checks, 52-week high resistance penalties, and exact Indian **CNC delivery charges** (STT 0.1% both legs, stamp duty, NSE txn, SEBI, GST, sell-side DP ₹23.60, discount brokerage).
  - Strict quote & history **staleness guards** and warning-capped setup scoring (`Setup score`, never labelled as win probability).
- **Cross-Stock Quant Lab** (`quant_lab.py`, `QuantLab.tsx`)
  - **Cross-stock calibration** across all cached `EQ` stocks with **strict causal backtesting** (entry-day stop-loss enforced, zero same-day exit/re-entry overlap, leg-by-leg CNC fees, `>22%` unadjusted jump exclusion).
  - **Realistic shared-cash portfolio replay** enforcing actual available capital and max concurrent slots (ranking competing same-day signals by causal score).
  - **Walk-forward In-Sample (60%) / Out-of-Sample (40%)** split, **1,000-trial seeded Monte Carlo** drawdown & losing-streak bootstrap, and **controlled filter ablation** (`NIFTY 50 > EMA50`, `RS > NIFTY 20d`, `Min Net R:R`, `Min RVOL`).
  - Separate **Mean-Reversion / Recovery Scanner** (oversold quality pullbacks with stabilization confirmation targeting `EMA20 / 1.8R`) + free **Google News India RSS** event tagging.
- **Automated Forward Paper Trader** (`paper_forward.py`)
  - Virtual `₹2,10,000` account (max 6 slots, 15% allocation, 1% risk, CNC fees + 10 bps slippage) tracking **`Momentum + NIFTY 50 > EMA50` (`5–15d`)** automatically during live market hours with atomic disk persistence (`backups/paper_forward_test.json`).
- **Free AI Trading Copilot & Swing Explanations** (`providers.py`)
  - Supports **Google Gemini** (free tier, `gemini-3.5-flash-lite` with automatic fallback across fast Flash-Lite models) → **Groq** (free tier) → optional **OpenAI**. Grounded strictly in real workspace/Upstox data with read-only enforcement.
- **Encrypted Phone Access via Tailscale**
  - `npm.cmd run phone` serves the UI over your private Tailscale `100.64.0.0/10` network (and laptop `127.0.0.1`) while keeping the Python FastAPI backend strictly locked to `127.0.0.1`.

---

## Honest Quantitative Findings (Real Cached NSE Data)

Run across **1,868–1,923 clean NSE `EQ` stocks** (`5–15d` CNC bracket, ₹2,10,000 capital, 1% risk, 15% cap, 10 bps slippage, exact Indian CNC + DP ₹23.60 fees, zero curve-fitting):

| Strategy / Filter | OOS Trades | OOS Win % | OOS Avg % | OOS PF | Portfolio % | Max DD | Portfolio OOS ₹ |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Momentum (Baseline)** | 2,918 | 32.2% | −2.25% | 0.54 | +10.26% | 8.32% | +₹1,416 |
| **Momentum + `NIFTY 50 > EMA50`** | 1,619 | **39.3%** | **−0.81%** | **0.82** | +6.08% | **7.59%** | **+₹16,260** |
| Momentum + `RVOL ≥ 1.2×` | 1,884 | 31.6% | −2.37% | 0.53 | −23.63% | 27.76% | −₹41,438 |
| **Mean-reversion (Baseline)** | 3,226 | 49.3% | −0.49% | 0.79 | +0.62% | 12.65% | −₹30,785 |
| **Mean-reversion + `NIFTY 50 > EMA50`** | 1,218 | **53.8%** | **−0.12%** | **0.92** | −1.30% | **7.70%** | **−₹12,350** |
| Mean-reversion + `Min 1.5 Net R:R` | 427 | 28.3% | −1.58% | 0.56 | −18.11% | 23.15% | −₹26,697 |

**Key takeaway:** **`NIFTY 50 > EMA50`** was the only filter that consistently improved both strategies out-of-sample, while naive `RVOL ≥ 1.2×` and `Min 1.5 Net R:R` actually hurt performance. Neither strategy is proven consistently profitable yet — which is why real-money execution stays off while forward paper testing runs.

---

## Quick Start (Local)

Requires **Node.js 20+** (24 recommended), **npm**, and **Python 3.13/3.14**.

```powershell
# 1. Backend virtualenv
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt

# 2. Frontend packages
npm.cmd ci

# 3. Local environment (copy template and add your own keys locally)
Copy-Item .env.example .env
```

### Run modes

```powershell
# Standard local mode (reads .env automatically, binds strictly to 127.0.0.1)
$env:API_PORT="8002"; $env:PORT="3002"; npm.cmd run dev

# Interactive hidden-prompt Upstox session (keeps token in memory only)
$env:API_PORT="8002"; $env:PORT="3002"; npm.cmd run upstox

# Private mobile access over Tailscale (Python stays locked to 127.0.0.1)
$env:API_PORT="8002"; $env:PORT="3002"; npm.cmd run phone

# Production frontend build + serve
npm.cmd run build
node scripts/start.mjs --production
```

Open `http://127.0.0.1:3002` (or `http://<your-tailscale-ip>:3002` on your phone when using `npm.cmd run phone`).

---

## Environment Variables (`.env`)

Copy `.env.example` → `.env`. **Never commit `.env` or paste API keys into chat.** All frontend child processes strip server secrets in `scripts/start.mjs`.

| Variable | Purpose |
| :--- | :--- |
| `PORT`, `API_PORT` | Local web & FastAPI ports (defaults `3000` / `8000`) |
| `UPSTOX_ANALYTICS_TOKEN` | Free read-only Upstox Analytics Token (1-year validity; market data & V3 candles) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Free Google AI Studio key (default `gemini-3.5-flash-lite`) |
| `GROQ_API_KEY`, `GROQ_MODEL` | Free Groq fallback key (default `llama-3.3-70b-versatile`) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional paid fallback |
| `TERMINAL_API_TOKEN` | Private web→API token (required for Docker Compose) |
| `DATABASE_URL`, `REDIS_URL` | Optional PostgreSQL / Redis (defaults to local SQLite `terminal.db`) |
| `GROWW_API_KEY`, `GROWW_API_SECRET` | Optional read-only Groww quote adapter |
| `KITE_API_KEY`, `KITE_ACCESS_TOKEN` | Optional read-only Zerodha Kite quote adapter |

---

## Architecture

| Path | Responsibility |
| :--- | :--- |
| `app/`, `components/`, `lib/` | Next.js 16 + React + TypeScript UI, TradingView Lightweight Charts, Tailwind CSS |
| `app/api/[...path]/route.ts`, `app/api/equity/route.ts` | Same-origin API proxy with loopback + opt-in Tailscale (`100.64.0.0/10`) host guard & secret forwarding |
| `backend/upstox.py`, `upstox_live.py`, `upstox_ticks.py` | Strictly allowlisted read-only Upstox V2/V3 client, live quote/tick engine, and V3 candle loader |
| `backend/market_check.py` | Official Upstox NSE directory (`~3,258` cash symbols), batched quote sweeps, order-book imbalance |
| `backend/market_plans.py` | Full-market intraday breakout/breakdown scanner, breadth regime, MIS fees, atomic forward signal journal |
| `backend/intraday_targets.py` | Remaining-time volatility decay + Upstox V3 5-minute empirical MFE/MAE & EV calculator |
| `backend/swing_plans.py` | Duration-bracket (`2d–120d`) CNC swing engine, fee-aware sizing, causal backtest, disk-cached V3 enrichment |
| `backend/quant_lab.py` | Cross-stock calibration, shared-cash portfolio replay, Monte Carlo bootstrap, filter ablation, recovery scanner, RSS event tags |
| `backend/paper_forward.py` | Automated virtual `₹2,10,000` forward paper trader (`Momentum + NIFTY 50 > EMA50`) |
| `backend/providers.py` | Free-first AI provider router (Gemini → Groq → OpenAI) with fallback & JSON sanitization |
| `backend/nse.py`, `swing.py`, `daily.py` | Zero-credential NSE MCP clients & end-of-day Bhavcopy research |
| `backend/risk.py`, `paper.py`, `store.py` | Independent risk gate, integer-paise paper ledger (SQLite / PostgreSQL), migrations & audit log |

---

## Key API Endpoints

Interactive OpenAPI docs run at `http://127.0.0.1:<API_PORT>/docs`.

- **Upstox read-only & ticks:** `GET /upstox/status`, `GET /upstox/quote`, `GET /upstox/history`, `GET /upstox/ticks`
- **Intraday Opportunities:** `POST /upstox/plans`, `GET /upstox/plan-context/{symbol}`, `POST /upstox/intraday-targets`, `GET /upstox/signal-journal`
- **Swing & Quant Lab:** `POST /upstox/swing-plans`, `POST /upstox/swing-analyze`, `POST /upstox/swing-backtest`, `POST /upstox/calibration`, `POST /upstox/experiments`, `POST /upstox/recovery-scan`, `GET /upstox/symbol-events/{symbol}`
- **Auto Paper Forward Test:** `GET /upstox/paper-forward`, `POST /upstox/paper-forward/step`, `POST /upstox/paper-forward/toggle`
- **NSE MCP & Workspace:** `GET /nse/stock`, `GET /nse/history`, `GET /nse/analysis`, `GET /nse/daily`, `POST /copilot`, `POST /orders`, `POST /backtest`

---

## Tests & Verification

```powershell
.\.venv\Scripts\python.exe -m pytest -q
npm.cmd run build
npm.cmd run test:e2e
```

Current status:
- `npm.cmd run build` → **Passing** (`Next.js 16.5.3` Turbopack).
- `pytest` → **127 / 128 passing** *(known failing test to fix: `tests/test_market_check.py::test_board_clears_rejected_batch`)*.
- `tests/conftest.py` isolates pytest automatically from real `.env` credentials.

---

## Known Limitations & Disclosures

- **No real-money execution** — requires a Standard Upstox OAuth Trading App, SEBI-mandated registered Static IP, daily login token, order-book reconciliation, and explicit manual confirmation gates.
- **Survivorship bias & corporate actions** — historical backtests cover currently listed NSE stocks over the last 12 months; stocks with any `>22%` single-day jump are excluded rather than adjusted.
- **Stop-losses cannot prevent overnight gaps** — backtests model realistic gap stops and check stop-loss strictly before target on ambiguous bars.
- **Local hosting** — runs on your Windows laptop (background auto paper trader pauses when the machine sleeps or stops).
- **Performance backlog** — next engineering milestone focuses on production serving, cutting redundant fetches, and pushing delta price updates over WebSocket instead of 1s polling.

See also [docs/UPSTOX.md](docs/UPSTOX.md), [docs/STRATEGIES.md](docs/STRATEGIES.md), and [PROGRESS.md](PROGRESS.md).
