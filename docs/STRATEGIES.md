# Research and execution assumptions

## Replay

The primary scenario generates 375 one-minute OHLCV bars per instrument from 09:15 IST. The initial cursor exposes 266 completed bars. Every quote carries its source, completion timestamp and Replay status. Index volume is synthetic chart activity. Sector tiles show equal-weight moves within the sampled universe. They represent the sample rather than official sector indices. The generator is the reproducible dataset. A CSV excerpt is supplied under `backend/data/`.

## Technical readings

The market feed calculates 20-period SMA and EMA, Wilder RSI and ATR with a 14-period seed, MACD as EMA12 minus EMA26, 20-period Bollinger bands at two population standard deviations, typical-price VWAP, relative volume against up to 20 preceding bars and trailing high/low levels. Relative volume and breakout references exclude the current bar. Scanner readings use completed one-minute bars. Chart overlays use the selected chart interval. The last aggregated interval may be partial.

## Strategy lab

Each simulation uses the selected equity, completed replay history, capital, allocation, round-trip assumptions specified per side, stop and target percentages. Signal inputs end at the previous bar. Entries execute at the next open with adverse slippage. Quantity is limited by available cash and 5% of the previous bar's volume.

| Strategy | Entry condition |
| --- | --- |
| Moving average crossover | Fast SMA crosses above slow SMA. A reverse crossover exits at the next open. |
| Opening range breakout | Previous close exceeds the high of the first 15 completed minutes. |
| VWAP trend | Previous close exceeds session VWAP and MACD is positive. |
| RSI mean reversion | RSI14 is below 35. |
| Volume breakout | Relative volume exceeds 1.5 and the last close exceeds the preceding range high. |
| Momentum | Fast-period price momentum is positive and fast SMA exceeds slow SMA. |
| Range breakout | The last close exceeds the preceding 20-bar high. |
| Sector relative strength | Session return exceeds the equally weighted peer return by 20 basis points and the short trend is positive. A sector with no other sampled peer cannot qualify. |
| Gap continuation | The simulated opening gap exceeds 0.5%, followed by a close above the opening bar high and VWAP. |
| Custom rules | Apply AND or OR across VWAP, relative volume, MACD and RSI conditions selected in the visual builder. |

The engine holds one long position at a time. It checks gap exits before intrabar levels and assumes the stop executes first when both levels are touched in a bar. It flattens remaining exposure at the final observed close, applying fees and slippage. The equity curve marks positions each bar. The optional final-30% holdout enters only in the test window while permitting prior bars for indicator warmup.

Single-session results support return, win rate, average gains and losses, gross-gain/gross-loss profit factor, expectancy, equity and drawdown. Undefined ratios appear as unavailable. Annualized performance, monthly returns, Sharpe and Sortino need a longer verified series. Synthetic backtests provide no evidence of real-market profitability.

## Daily plans

The first pass requests all alphanumeric ticker prefixes from the cash-market MCP endpoint. Capped prefixes split into smaller queries. Symbols are deduplicated, preferring EQ. The scanner requires all prefix requests to succeed, at least 1,000 symbols and at least 80% matching post-close timestamps. Missing, stale or unusable rows are marked. The report covers the symbols returned by NSE, which may differ from a master listing of every security.

The screen uses the last trade in the post-close snapshot, which can differ from the official daily close. Divide the 30-day percentage move by 15 and the daily percentage move by 5. Clamp each to −1 through +1 and multiply by 45 and 30 respectively. Add up to ±25 for the last price's position in the daily high-low range, from −25 at the low to +25 at the high. A zero-width range has no score.

Only EQ names priced at ₹20 or more with estimated volume times price of at least ₹5 crore advance. Daily and monthly changes must have the same sign and absolute magnitudes below 9.5% and 60%. A minimum absolute score of 35 is required. Take up to 15 names per side, breaking ties by approximate traded value then symbol. Check 50 completed daily bars, corporate actions, volume and volatility for these names. Require matching direction with a trend score of at least +50 or at most −50. Exclude snapshot-to-close deviations above 3%. Buy studies also require relative volume of at least 1 and RSI below 75. Rank by absolute trend score, then absolute screen score and ticker. These weights and cutoffs are illustrative and have not been validated as a trading advantage.

The long example permits only an opening print between the official close and close plus one quarter ATR. At the upper end, subtract two ATR for the stop and add twice the initial risk for the full target. Model prices are rounded down to paise and do not enforce instrument-specific tick sizes. Position size is the smallest whole-share limit from 10% of capital, 1% of previous volume and the risk budget. Each side costs an assumed 17 basis points. Risk per share includes buying costs at the ceiling and selling costs at the stop. Default paper capital is ₹1,00,000 and default risk is 0.5% per idea. The combined illustration takes up to three affordable alternatives and does not account for account holdings or correlations.

The example exits on the first stop or target touch, the open after a negative daily swing score, or the tenth session's close. If both levels are touched in a daily bar, assume the stop first. A separate sell review models closing an existing long at the next open. It uses the prior close only to illustrate proceeds. No shorts are simulated in this view. Stop prices can differ materially from fills, especially across [gaps or fast markets](https://www.investor.gov/introduction-investing/general-resources/news-alerts/alerts-bulletins/investor-bulletins-15).

The display expires at the next regular weekday opening, skipping weekends and dates in [NSE's 2026 capital-market circular](https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf). For years outside this calendar it uses the next weekday. Check [NSE session notices](https://www.nseindia.in/resources/exchange-communication-holidays) for special sessions or changes. The scanner does not track fills, positions or later exit conditions. A shortlist omission is not an exit signal.

## NSE swing research

This read-only workspace uses [NSE Bhavcopy MCP](https://www.nseindia.in/nse-mcp). The universe starts with a turnover ranking by traded value for the most recent published breadth date. Each symbol must match that session. A missing date, future date, date older than five calendar days, insufficient candles, missing latest volume, unavailable corporate actions, material split or similar event, gap over seven calendar days, or absolute close change above 20.5% blocks scoring in the analysis window. These checks cannot identify every bad record. Prices are unadjusted. The separate T0 series is excluded. A T0-only date truncates usable history to later sessions.

The score uses 50 completed bars at a time. EMAs start at the first close with smoothing factor 2/(period + 1). MACD uses EMA12 minus EMA26 with an EMA9 signal. RSI and ATR use a 14-period mean followed by Wilder smoothing. Flat closes give RSI 50. Session VWAP uses reported traded value divided by volume when the result lies within that day's range. It is displayed for context. The 20-day range and mean volume exclude the latest candle.

| Observation | Positive vote | Negative vote | Weight |
| --- | --- | --- | --- |
| Close vs EMA20 | Above | Below | 25 |
| EMA20 vs EMA50 | Above | Below | 20 |
| MACD vs signal | Above | Below | 15 |
| RSI | Above 55 | Below 45 | 10 |
| Close vs prior range | Above high | Below low | 20 |
| At least 1.5 times average volume | Price rose | Price fell | 10 |

Other readings give zero points. The thresholds of +50 and −50 identify bullish and bearish evidence. All other scores are mixed. These are illustrative heuristic weights. A score of 80 does not imply an 80% win rate.

For each simulation day, yesterday's score of at least +50 permits an entry at the open with adverse slippage. Position size is the smallest whole-share limit from risk budget divided by twice prior ATR, 25% of available cash including entry fees, and 1% of prior volume. The displayed scenario uses the last close as a reference. The simulation recalculates levels from its entry. Stop distance is two ATR and target distance is four ATR. Gaps below stops exit at the open. Favourable gap exits are capped at the target. Negative scores trigger next-open exits. When both intraday levels are hit the stop wins. The tenth session and test end force a close.

The simulator tracks daily closing equity and peak-to-trough percentage drawdown. Fees and adverse slippage are in basis points per side. The defaults of 12 and 5 are editable assumptions. This model omits dividends, interest, order queues, partial fills, exchange limits and any costs beyond the inputs. The first 50 bars warm up the indicators. The test evaluates the selected stock alone. Selecting today's leaders introduces selection bias and cannot establish historical portfolio performance. No result is a forecast.

## Opportunity scores

Directional bias follows price versus session VWAP. VWAP trend contributes 25 points, MACD alignment 20, directional session momentum above 0.4% another 20, relative volume of at least 1.4 another 25, and directional RSI confirmation 10. A setup needs at least 80 points and relative-volume confirmation. Other combinations return **No trade**.

The reference stop distance is the larger of two ATRs and 0.2% of price. A two-risk-unit target and illustrative size appear with eligible setups. The heuristic size uses the configured per-trade and single-stock percentage limits. Orders still pass through the current independent account limits. Bearish setups are research observations in this long-only simulator. Licensed news and synthetic prices are isolated, so the demo score uses technical factors only.

## Paper execution

Market orders wait for the next replay bar. Limit orders require their trigger price to trade. Stop orders require a trigger crossing and can slip at a gap. Paper execution uses two basis points of adverse slippage and five basis points of fees per side, with a one-paise minimum. These are configurable research assumptions in the backtester and fixed scenario assumptions in the paper ledger. They are inclusive approximations. Exact taxes and exchange fee schedules are pending.

Market entry requires a stop below the estimated fill. New buys face per-trade, stock, sector, cash, drawdown, daily-loss, aggregate exposure and simulated liquidity checks. A synthetic 10% price band applies to order admission and entry fills. Actual exchange circuit bands are instrument-specific. The ledger blocks duplicate resting orders and adding to a losing position. Leverage and short positions are disabled. An emergency stop preserves exits and cancels pending buys.

Weighted cost includes buy fees. Partial reductions allocate integer-paise cost proportionally. Protective stops exit the whole position. A trailing stop ratchets after observing a completed bar and first applies on the following bar. Imported holdings are capital contributions at their stated cost. Portfolio history shows cash P&L and a separate NIFTY replay comparison over its observed interval.
