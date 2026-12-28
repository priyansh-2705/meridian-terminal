# Meridian implementation record

## Automatic daily plans

The scan for the 24 December 2026 close returned 3,183 distinct cash-market symbols. It computed 2,941 snapshot scores. The other 242 lacked usable momentum, volume, range or timestamp data. Thirty symbols progressed to daily-history checks. Seven buy studies and thirteen exit reviews qualified. These are counts from a particular published session and change with the market.

The backend checks for a new close every 15 minutes while running. The completed report survives restarts in the local Meridian cache. The dashboard provides adjustable paper sizing, price and time exits, existing-holding exit illustrations and a searchable exclusion list. No real order submission or monitoring is enabled. The full two-stage strategy has not been historically validated. The regular-session cutoff uses the published 2026 calendar and a weekday fallback for other years.

The production build, 59 backend tests and 12 browser tests passed. Verification included the real NSE scan, desktop and phone layouts, stop and target math, zero-share cases, holdings input and the running service on port 3001.

## NSE swing research

Added a read-only shortlist for 8, 20 or 50 NSE turnover leaders, a saved watchlist or up to 50 custom tickers. Each eligible symbol gets a 50-session technical score, evidence for and against the trend, range breaks, volume context, session VWAP when supported, and a long-only risk illustration for qualifying setups. Insufficient history, inconsistent dates and unadjusted price discontinuities are excluded. The simulation uses prior-session evidence, next-open fills, configurable costs and conservative daily exit rules. See [the methodology](docs/STRATEGIES.md#nse-swing-research).

The production build, 53 backend tests and 10 browser tests passed. Public NSE checks included the turnover list and a RELIANCE backtest. In the 24 December 2026 snapshot, five of eight default symbols were eligible. Two lacked enough sessions and one had a split and bonus. The RELIANCE test shortened its history after a T0-only session and produced four trades. This sample is too small to establish performance. The optional AI interpretation was tested with a fixture. No OpenAI key was configured on the running server. Ranking and simulation use fixed rules and require no AI key. There is no live order execution.

## NSE MCP research

Added [NSE market](http://127.0.0.1:3000/#nse-market) with credential-free, delayed cash quotes, index groups, market movers, daily breadth, a sortable prefix search and a local watchlist. The 1–3 month daily candlestick chart shows volume, unadjusted prices and corporate action dates. Each panel uses its own source time. Failed requests display an error and never substitute synthetic prices.

Verified both [official NSE MCP servers](https://www.nseindia.in/nse-mcp) via the backend and Chrome with desktop and mobile layouts. The build, 41 Python tests and 8 browser tests passed with the optional public NSE check enabled. No broker credentials were needed. The data is for non-commercial research. Paper fills and automated signals remain tied to the synthetic replay. Real-time streaming and broker execution remain outside this integration.

## Groww integration

The updated launcher waits for hidden input before starting Next.js. The optional `npm.cmd run groww:token` command accepts a single daily access token. Failures now identify sign-in or quote retrieval, include the HTTP status and recognized Groww error codes, and suppress broker message bodies. The follow-up backend suite passed 35 tests, including simulated token rejection, quote denial and both prompt modes. Live account permissions remain unverified.

The production build, Compose configuration validation, 30 backend tests and 6 browser tests passed. Groww testing used mocked HTTP responses and a browser fixture. The private credential prompts and real broker account still need an interactive check by the account owner.

Added the daily approval and direct access-token flows, session-only hidden prompts through `npm.cmd run groww`, and on-demand NSE cash snapshots in Connections. Market data is read-only. The broker data path is isolated from the synthetic ledger. No live credentials were used. Verification with a newly approved Groww key and market-data entitlement is outstanding. Continuous streaming, candle history and connecting real prices to the rest of the terminal are pending.

## First working version

The local demo runs end to end from screening and charting to an order, risk review, replay fill, portfolio marking and journal. The fixed scenario contains 20 NSE equities and 4 index scenarios including BSE SENSEX. The simulator uses a single account, one trading day and ₹10,00,000 of initial virtual cash. Live execution is absent.

| Phase | Implemented | Remaining work |
| --- | --- | --- |
| 1 · Foundation | Next.js, React, FastAPI, validated endpoints, transactional ledger, migration, automated test environments, Docker builds defined | Run the PostgreSQL and Redis stack, validate database restores and add multi-user identity and authorization |
| 2 · Markets | Synthetic replay, WebSocket updates, saved watchlists and scanner presets, sector heatmap, breadth, comparison charts, price levels, volume, moving averages, VWAP, bands and fill markers | Licensed streaming data, broader NSE/BSE coverage, large-universe testing, exchange calendar, corporate-action handling, full scanner filters, indicator panes and event overlays |
| 3 · Intelligence | Authorized JSON import, linked historical government release, duplicate suppression, optional OpenAI classification, evidence validation, read-only copilot, technical opportunity scores and pre-market hypothesis monitoring | Validate model and publisher connections with approved credentials, add point-in-time corporate and global feeds, news-aware scoring, scheduled morning reports and event clustering |
| 4 · Strategies and paper | Nine built-in technical rules plus a custom AND/OR builder, single-session cost-aware backtesting, holdout mode, market, limit and stop orders, trailing exits, fees and journal | Multi-session and multi-symbol histories, walk-forward and sensitivity studies, additional risk-adjusted metrics, point-in-time news strategies, partial fills, short and delivery product handling |
| 5 · Portfolio and risk | Exposure, liquidity, stop-risk, loss and drawdown checks, emergency stop, contributed holdings, sector allocation, session P&L, in-app alerts | Actual circuit bands, portfolio volatility, daily reporting, more alert types and optional Telegram delivery |
| 6 · Providers and reliability | Read-only Kite snapshot code, server-side secrets, same-origin protections, request limits, revision recovery, audit records and backup script | Broker authentication lifecycle, live subscription recovery, Upstox and Angel One adapters, reconciliation, production monitoring and regulatory verification. Any future live execution needs explicit enablement and manual order confirmation. |
| 7 · Verification | Production frontend build, 18 backend tests, 5 browser tests, desktop and mobile visual inspection, Compose configuration validation, setup and strategy documentation | Postgres and Redis integration tests, provider contract tests with credentials, load testing and a deployment security review |

## Verification record

- The production build completed with TypeScript checks. The local API and browser used SQLite during verification.
- Pytest passed 18 tests. Starlette emitted a deprecation warning about its current HTTP test client.
- The first browser run exposed a WebSocket endpoint bound to the build-time API port. Runtime port discovery was added. The expanded five-test Playwright suite passed, including an assertion that the stream connected. It also exercised chart comparison, the pre-market report, historical news import, a paper fill, backtesting, scanner filtering, layout persistence and mobile navigation.
- Compose configuration validation passed. The Docker engine was unavailable, so no container runtime result is claimed.
- AI evidence acceptance and rejection were tested with a stub provider. OpenAI, licensed news and Kite credentials were unavailable. No broker order was requested or placed.
- Verification was consolidated across features. Individual phase-by-phase browser sign-offs are outstanding.

## Decisions and next milestone

Local SQLite and a deterministic generator allow offline use. PostgreSQL and Redis are configured for Compose. Standard-library calculations keep the current replay reproducible, with a custom backtest engine and no pandas or NumPy dependency. The interface uses Tailwind, a Radix-based switch and custom terminal controls. The single-workspace ledger serializes changes in a database transaction. A read-only quote check stays isolated from the simulated ledger. The news importer keeps a separate publication clock to avoid attributing synthetic price action to real announcements.

The next milestone is a verified, licensed historical provider with point-in-time symbol membership, exchange sessions, corporate actions and source metadata. It supplies the data needed for multi-session research and news-aware replay. The synthetic workflow remains independently runnable through the [setup guide](README.md). See [strategy assumptions](docs/STRATEGIES.md) for the current calculation and execution model.
