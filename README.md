# Meridian Trading Terminal

Meridian is a single-user Indian equities research and paper-trading workspace. It starts with ₹10,00,000 in virtual cash and a paused, deterministic market replay. The replay opens on 18 February 2025 with 20 NSE equities and four index scenarios, including BSE SENSEX. Prices and volumes are synthetic. The date identifies the scenario.

## Run locally

Use Node.js 24, npm, and Python 3.14. Run the following in PowerShell from the project directory.

```powershell
py -3.14 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd ci
npm.cmd run dev
```

Open [the terminal](http://127.0.0.1:3000). The launcher starts Next.js and FastAPI together on loopback. SQLite creates the local ledger on first launch. On Linux or macOS, create the environment with `python3.14 -m venv .venv`, use `.venv/bin/python`, and replace `npm.cmd` with `npm`. For a production frontend build, run `npm run build` followed by `node scripts/start.mjs --production`. Stop the launcher with Ctrl+C.

### Explore real NSE data

With the launcher running, open [NSE market](http://127.0.0.1:3000/#nse-market) or click **NSE data** on Market overview. Use the regular `npm.cmd run dev` command. This view needs internet access and works without a broker login, token or API key.

1. Enter a cash-market ticker such as `RELIANCE`, `INFY` or `M&M` and click **Look up**. The bookmark saves a shortcut in this browser.
2. Check the quote's IST timestamp. The daily candlestick chart and market breadth come from the most recent published end-of-day files. Their dates can differ from the quote date. **1M**, **2M** and **3M** set the chart range. Prices are unadjusted. Check ex-dates in **Corporate actions** before interpreting large moves.
3. Select **Equities** to sort by volume, change or price. NSE returns at most 500 rows per request. Filter by a symbol prefix to narrow the results. Sorting applies to the returned rows only.
4. Use **Refresh** or turn on **Auto · 1 min** for periodic updates while the tab is visible. Meridian caches quotes, indices and equity lists for 60 seconds, movers for 5 minutes, daily data for 15 minutes and corporate actions for an hour. Older quotes are marked **Last published**.

[NSE MCP](https://www.nseindia.in/nse-mcp) provides free data for informational, non-commercial use. Intraday prices are delayed by 1–3 minutes before local caching. NSE market is read-only. Market overview, signals, alerts and simulated orders still use the synthetic replay. Opening NSE market pauses replay in this tab.

### Automatic market-wide screen

Open **Daily plans** in the sidebar or [use the default local link](http://127.0.0.1:3000/#daily-plans). The regular launcher and Compose start the scanner with the API. It checks for a new published session every 15 minutes while the server runs. Set `MERIDIAN_DAILY_SCAN=0` before launching to defer the scan until the first visit to Daily plans. No browser tab needs to stay open after the scan starts. Closing the server stops updates.

The scanner enumerates the current NSE cash list by ticker prefix and checks every returned symbol. The count can change between sessions. It runs deeper 50-session checks on up to 15 leaders per direction. **All symbols and exclusions** explains individual skips. When a request fails, the page shows progress or an error while the server retries. A completed report is cached under `%LOCALAPPDATA%\Meridian\daily-screen.json` on Windows or `~/Meridian/daily-screen.json` otherwise. The file contains public research results only.

**Buy studies** shows conditional paper entries, share quantities, stops, targets and time exits. Change the illustrative capital and risk inputs to recalculate the estimates. **Sell if held** uses the share quantity you enter for the selected stock. Capital and share inputs stay in the current browser view. The application has no brokerage holdings feed, automatic trade execution or protective orders. Open **Evidence & tests** to inspect the underlying trend. The separate swing backtest cannot establish the performance of the full-market strategy.

The [NSE MCP service](https://www.nseindia.in/nse-mcp) is for non-commercial information and learning. These scenarios use unadjusted daily prices and do not monitor the next open. Review [assumptions and exclusions](docs/STRATEGIES.md#daily-plans).

### Research swing setups

Open [Swing research](http://127.0.0.1:3000/#swing-research) or click **Analyse swing** on a quote in NSE market. The default scan uses the eight highest-turnover symbols from the latest published NSE session. Choose 20 or 50, select **Watchlist**, or enter up to 50 tickers separated by commas or spaces. The list updates as checks finish. **Refresh** repeats the scan using the server cache. Open the page again or refresh after each new session.

Select a row for the score breakdown, session VWAP, momentum, volume and prior support and resistance. Sort by daily change, relative volume or rule score. **Excluded from ranking** explains missing data or potentially distorted prices. The list covers the current scan only. Score is a directional rule total, not a probability or a recommendation.

**Risk & backtest** shows a hypothetical long scenario when the rules qualify. Test 6 or 12 months of published history with your own assumptions for capital, risk, fees and slippage. Results include simulated net return, drawdown, costs and trades. Check the effective date range and sample warnings. See [methodology](docs/STRATEGIES.md#nse-swing-research).

The calculations need no broker or AI key. To enable **Explain with AI**, set `OPENAI_API_KEY` on the backend and restart. Clicking it sends the selected ticker and derived evidence to the configured OpenAI model. Charges may apply. Generated text does not alter rankings or place trades. The original Opportunities, Strategy lab and Trading copilot still use the replay for stock prices.

### Try one complete trade

1. Select a watchlist row to chart an equity. Use **Compare charts** to inspect a second instrument. The chart toolbar includes intervals, overlays, a horizontal drawing level and fullscreen.
2. Open **Paper order**, choose RELIANCE, and enter one share. Review the proposed protective stop and submit.
3. Click **Advance replay one minute** in the sidebar. Market orders become eligible at the next bar's open. Limit and stop entries wait for their price conditions.
4. Open **Paper portfolio** to inspect the position, execution price, fee and unrealized P&L. Submit a sell order and advance again to realize the result.
5. In **Risk management**, activate the emergency stop to cancel resting buys and block new entries. The account reset requires typing `RESET`.

**Play replay** advances one simulated minute every four seconds while that browser is active. Multiple tabs requesting the same step advance the account once. The tape stops after the final minute. Ctrl+K or ⌘K searches pages and instruments.

## Docker

Copy `.env.example` to `.env`. Set a private, URL-safe `POSTGRES_PASSWORD` and `TERMINAL_API_TOKEN`. The latter authenticates the web server to FastAPI. Compose publishes only the local web port.

```powershell
docker compose up --build -d
docker compose logs -f api web
```

The Compose deployment uses PostgreSQL for the ledger and Redis for immutable candle caching and revision notifications. The API applies the SQL migration at startup. `docker compose down` stops the services and retains the named ledger volume.

## Architecture

| Component | Responsibility |
| --- | --- |
| `app/`, `components/`, `lib/` | Next.js, React and TypeScript workspace, Tailwind styling, accessible Radix-based switch, native modal dialogs and TradingView Lightweight Charts |
| `backend/market.py` | Seeded market provider, bar aggregation, deterministic indicators and technical evidence scoring |
| `backend/nse.py`, `components/NseMarket.tsx` | Read-only NSE CM Market and Bhavcopy MCP clients, cached responses and research dashboard |
| `backend/swing.py`, `components/SwingResearch.tsx` | Published daily data checks, technical evidence, ranking, optional interpretation and simulations |
| `backend/daily.py`, `components/DailyPlans.tsx` | Automatic market-wide screen, dated cache, shortlist and paper scenarios |
| `backend/premarket.py` | Prior-session levels, ranked hypotheses and sequential confirmation checks |
| `backend/research.py` | Configurable next-bar simulation with costs, slippage and holdout evaluation |
| `backend/risk.py`, `backend/paper.py` | Independent risk gate, virtual fills, fees, holdings, protective orders and cash accounting |
| `backend/providers.py` | Authorized JSON news import, structured AI interface and read-only Kite quote adapter |
| `backend/store.py`, `backend/migrations/` | Transactional single-workspace ledger and audit records in SQLite or PostgreSQL |
| `backend/cache.py`, `backend/api.py` | FastAPI routes, schema validation, optional Redis, WebSocket revisions and connection recovery |

The paper ledger stores amounts in integer paise. The SQLite writer takes an immediate transaction. PostgreSQL locks the workspace row. Changes and audit entries commit together. Retryable order commands require UUIDs. State is durable across restarts. One JSON workspace row deliberately keeps order, cash and holding changes atomic for a single user. A multi-account installation needs its own account model and authorization.

## Configuration

Local demo mode needs no secrets. Copy `.env.example` to `.env` for optional integrations and restart the services.

| Variable | Use |
| --- | --- |
| `PORT`, `API_PORT` | Local launcher ports. Defaults are 3000 and 8000. |
| `DATABASE_URL` | SQLAlchemy URL. Local default is the project file `terminal.db`. PostgreSQL uses `postgresql+psycopg://user:password@host/database`. |
| `REDIS_URL` | Optional cache and revision bus. The database remains authoritative if Redis is unavailable. |
| `TERMINAL_API_TOKEN` | Private server-to-server token. Set it in both the web and API processes. Compose requires it. |
| `API_ORIGIN` | Internal FastAPI origin when running the web process separately. The local launcher assigns it from `API_PORT`. |
| `PYTHON_BIN` | Optional absolute path to the project interpreter. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional structured analysis and copilot routing. Default model is `gpt-4.1-mini`. |
| `NEWS_FEED_URL`, `NEWS_FEED_TOKEN` | Operator-authorized HTTPS JSON feed and optional bearer token. |
| `KITE_API_KEY`, `KITE_ACCESS_TOKEN` | Server-side credentials for an explicit, read-only Kite snapshot. |
| `GROWW_API_KEY`, `GROWW_API_SECRET` | Optional server-side pair for Groww's daily approval flow. The interactive launcher accepts both through hidden inputs. |
| `GROWW_ACCESS_TOKEN` | Optional alternative daily access token. It takes precedence over the pair in non-interactive mode. |
| `POSTGRES_PASSWORD` | Compose database password. Use URL-safe characters or supply an appropriately encoded database URL. |

### Market data

#### Groww

For a local Windows session, stop the previous launcher with Ctrl+C. Approve a new key through [Groww API keys](https://groww.in/trade-api/api-keys). Use a fresh key if any part of the secret has appeared in a screenshot or chat. Start from the project directory.

```powershell
npm.cmd run groww
```

Enter the API key in the terminal and press Enter, then enter the API secret and press Enter. Both prompts hide the characters. The interactive launcher sets the credentials in the Python process for this session. It writes neither value to the project directory. Ctrl+C ends the session. For unattended startup or Compose, use the optional server environment variables in the table above. Keep credentials outside synchronized folders.

If **Groww sign-in failed** appears, check daily approval and use the copy buttons to get the full key and matching secret. You can also use **Generate API keys → Access Token** in Groww, stop Meridian and run `npm.cmd run groww:token`. This prompts for one daily access token. If **Groww quote failed** appears, the HTTP status identifies which check to make next. A 401 indicates a rejected session token. For 403, check that your account has Live Data API access. A 403 alone cannot establish the reason for denial. [Groww authentication and errors](https://groww.in/trade-api/docs/curl)

Open [Connections](http://127.0.0.1:3000/#connections), select a supported NSE equity under **Groww · NSE cash**, and click **Check Groww quote**. The first request exchanges the approved key and secret for a session token. The server caches that token in memory until expiry. Credentials loaded means the fields are present. A successful quote verifies access. Each click requests a snapshot. A trade timestamp older than 60 seconds is labeled stale. Missing or future trade times have unknown freshness.

The provider reads NSE cash quotes for the 20 supported symbols. The dashboard, scanner, alerts, charts, portfolio and simulated fills still use the synthetic source. The broker adapter has no order functionality. Groww requires daily approval for the key-and-secret flow, and access to quotes depends on your plan. [Groww authentication](https://groww.in/trade-api/docs/curl) · [Market data](https://groww.in/trade-api/docs/curl/live-data) · [Plan coverage](https://groww.in/blog/api-trading-on-groww)

#### Zerodha

Obtain market-data entitlements and an access token using the broker's approved login flow. Set the two Kite variables, restart, and open **Connections → Check broker quote**. The adapter requests an exchange-qualified symbol, validates its presence, preserves the exchange timestamp and labels quotes more than 60 seconds old as stale. A provider failure remains visible. The replay, chart and paper fills continue to use their named synthetic source. Streaming broker subscriptions, OAuth lifecycle automation and real-money order routing are pending. [Kite authentication](https://kite.trade/docs/connect/v3/user/) · [Kite quote contract](https://kite.trade/docs/connect/v3/market-quotes/)

### News and AI

In **News intelligence**, use **Load historical release** to import the bundled summary of the February 2025 government WPI release. It retains its original publisher, URL and publication time. **Sync feed** imports up to 100 items from the configured endpoint, subject to a 1 MB payload limit. Use an exchange-approved distributor or your licensed service to supply the normalized feed. The adapter expects an array in the format of `backend/data/historical_news.json`. [Original PIB release](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2103131)

Each record requires `title`, `body`, `source`, an HTTP(S) `url` and a timezone-aware `published` timestamp. Use a supported equity `symbol` for company-specific news or null for market-wide developments. An optional stable `event_id` identifies a common filing across publishers. Duplicate URLs, matching event IDs and closely matching titles in a two-day window are suppressed. Human review is needed for differently worded stories about the same event.

An optional `financial_context` object holds `amount_inr`, `basis`, `basis_inr`, `basis_asof` and `source_url`. Supported bases are Revenue, Market capitalization and Order book. The UI computes the percentage arithmetically. Denominators must be positive and dated no later than publication.

With an OpenAI key configured, **Analyze document** requests a structured interpretation, validates the response schema and checks that the cited evidence occurs in the submitted document. Ensure your feed licence permits sending text to an external model. Model classifications remain interpretations. Source content reaches the model as data, with no execution tools. Copilot selects from read-only tools and renders numeric answers from application records. The default local mode handles supported lookups without a model call. [OpenAI structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

## API

FastAPI serves [interactive documentation](http://127.0.0.1:8000/docs) and the [OpenAPI schema](http://127.0.0.1:8000/openapi.json) at the configured API port. With a token enabled, supply `X-Terminal-Token` when accessing the API directly. The web interface uses same-origin `/api/…` and attaches its token server-side.

| API routes | Purpose |
| --- | --- |
| `GET /snapshot`, `GET /history/{symbol}`, `GET /premarket` | Consistent account snapshot, completed OHLCV history and pre-market report |
| `POST /advance`, `WS /stream` | Compare-and-advance the session cursor and subscribe to revision notifications |
| `POST /watchlist`, `/layout`, `/presets`, `/alerts` | Persist workspace preferences, scanner rules and one-shot conditions |
| `POST /orders`, `/orders/{id}/cancel` | Submit or cancel a simulated order |
| `POST /risk`, `/holdings`, `/journal`, `/reset` | Manage limits, contributed holdings, journal and account lifecycle |
| `POST /backtest`, `/copilot` | Run deterministic research and read-only data lookups |
| `POST /news/historical`, `/news/sync`, `/news/{index}/analyze` | Import, deduplicate and classify sourced documents |
| `GET /connections/kite/{symbol}` | Explicit broker snapshot with freshness information |
| `GET /connections/groww/{symbol}` | On-demand NSE quote with source, last-trade and retrieval times, day change, volume and freshness |
| `GET /nse/stock?symbol=RELIANCE`, `/nse/equities?prefix=INF`, `/nse/indices`, `/nse/movers` | Delayed cash-market snapshots |
| `GET /nse/history?symbol=RELIANCE&months=3`, `/nse/breadth` | Unadjusted daily candles, corporate actions and exchange-wide counts |
| `GET /nse/universe`, `/nse/analysis?symbol=RELIANCE` | Latest turnover leaders and single-ticker end-of-day analysis |
| `GET /nse/daily`, `POST /nse/daily/retry` | Scan progress, complete dated report and retry after a failed publication check |
| `POST /nse/backtest`, `POST /nse/interpret` | Date-checked NSE simulation or optional AI interpretation, with no account writes |

## Verification and backups

The standard tests use fixtures for NSE. To also check both public NSE servers through the browser, set `$env:NSE_SMOKE='1'` in PowerShell before running the browser suite.

```powershell
.\.venv\Scripts\python.exe -m pytest -q
npm.cmd run build
npm.cmd run test:e2e
.\.venv\Scripts\python.exe scripts/backup.py
```

Browser tests launch an isolated SQLite account on ports 3100 and 8111 and use installed Chrome. `PW_CHANNEL=msedge` selects Edge. Test output includes desktop and mobile captures. The backup command uses SQLite's online backup API and checks the copy's integrity. With an explicit PostgreSQL URL it uses `pg_dump` from the installed client tools. Schedule this command with Task Scheduler or cron according to your retention needs. Keep backups outside shared folders when they contain private account activity.

## Deployment boundaries

The local web service is for a single trusted desktop. The API token protects the service boundary. Public hosting needs end-user authentication, authorization, TLS, secret management, monitoring and recovery validation. Keep broker credentials server-side. Live broker execution is absent in this version.

Before adding real execution, verify the current broker terms, data entitlements, exchange calendar and applicable SEBI requirements. The fixed replay calendar covers the bundled sessions only. Legal review, broker approval and exchange conformance are deployment work. [SEBI retail algo circular](https://www.sebi.gov.in/legal/circulars/feb-2025/safer-participation-of-retail-investors-in-algorithmic-trading_91614.html) · [SEBI implementation timeline](https://www.sebi.gov.in/legal/circulars/sep-2025/extension-of-timeline-for-implementation-of-sebi-circular-dated-february-04-2025-on-safer-participation-of-retail-investors-in-algorithmic-trading-_96979.html) · [Exchange timings and holidays](https://www.nseindia.com/resources/exchange-communication-holidays)

See [strategy assumptions](docs/STRATEGIES.md) and the [implementation and verification record](PROGRESS.md).
