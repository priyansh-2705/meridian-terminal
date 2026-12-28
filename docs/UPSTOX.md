# Check NSE prices with Upstox

Open the terminal from the meridian-upstox folder. For an existing local configuration and a completed production build, run

```powershell
Set-Location "C:\Users\priya\OneDrive\Desktop\meridian-upstox"
node scripts/start.mjs --production
```

Use [Market check](http://127.0.0.1:3000/#market-check) and leave the process running. If you change frontend code, run `npm.cmd run build` before restarting production. For development use `npm.cmd run dev`. Stop the server with Ctrl+C in its terminal.

## Morning checks

1. Start a few minutes before the open. In Market check look for the NSE symbol, instrument ID, retrieval time and last trade time. On a holiday or before regular trading the last trade can belong to a previous day.
2. After 09:15 IST, compare a liquid NSE equity such as RELIANCE with that same listing in the Upstox app. A recent trade is at most 60 seconds old and from the current regular session. The clock uses IST, weekdays and the 2026 NSE cash holiday list. Special sessions and later years require separate verification.
3. Click **Capture price** and enter the app price at that moment. The difference is the captured price minus the app price. During regular hours, the displayed last price refreshes every two seconds from the shared Upstox feed. The detailed quote fields such as volume and the range refresh separately about every eight seconds. Prices can move between requests. Compare the trade timestamps and repeat on two other stocks.
4. Give the NSE cash scan time to finish. It uses the public Upstox daily instrument directory, selects unique NSE_EQ instruments with INE identifiers in EQ, BE, SM, ST and BZ series, and requests batches of up to 180 keys. It runs on demand about once per minute while open. The results show the number of validated quotes and missing instruments. Each batch has its own request time. Sorting day moves does not score an investment.
5. Open **Pre-market brief** to compare a prior session range against a recent trade. The last trade crossing the level alone does not confirm a breakout. **Daily plans** uses a separate NSE end-of-day screen and its own expiry. The **Check Upstox** link opens a fresh price check on that stock.

## Live prices and timing

Open [Market overview](http://127.0.0.1:3000/#market-overview), [Market check](http://127.0.0.1:3000/#market-check), Stock scanner or Opportunities. The server opens one [Upstox V3 price stream](https://upstox.com/developer/api-documentation/v3/get-market-data-feed/) when a connected view is visible in regular hours. The browser checks this local price cache every two seconds. It skips overlapping requests, pauses in hidden tabs and resumes when visible. The server disconnects after roughly 30 seconds without demand.

- A dot beside a price means it came from the stream. Inspect the last trade time, since a refresh does not mean a trade happened. Unchanged or illiquid stocks may show old prices.
- If the stream is unavailable the display identifies snapshot mode. Do not treat snapshot prices as streaming data. Closed markets display the last available session.
- The full scan and strategy levels use the broader snapshots about once a minute. The faster price feed updates displayed prices and trade times independently. Watch for a trigger crossing and verify it against the same NSE listing. At the trigger, record the plan and time separately. No order or stop is placed.
- The selected candle interval, daily analyses, delayed NSE views and paper replay keep their own time bases.

## Full-market plans

[Opportunities](http://127.0.0.1:3000/#opportunities) ranks paper buy and short-sale triggers. [Stock scanner](http://127.0.0.1:3000/#stock-scanner) opens the searchable list of every returned symbol, including exclusions. Both views request the same Upstox batches about once a minute while visible. The instrument count changes with the daily directory and the returned quotes.

1. Enter paper capital, risk per idea, maximum allocation per position and an estimated round-trip cost. Choose **Apply limits**. Applied values stay in this tab while you check quotes. Reloading restores the defaults of ₹1,00,000, 0.5%, 10% and 15 basis points (0.15%). The inputs are independent of any account holdings and paper ledger.
2. Read the session and time. A closed-market preview uses only the last completed session and expires at the next regular open. From 09:15 until 09:20 IST the scanner waits for the opening range. Intraday levels require a trade since 09:20 within the last minute and a two-sided spread of at most 0.2%. No new entries from 15:00 IST. The illustrative time exit is 15:15 IST.
3. Open **Why this stock?** for the top ideas. Use **Verify price** to compare the same listing. An entry is a conditional trigger one tick beyond the current high or low. A sell scenario opens a simulated intraday short and closes with a buyback. Check eligibility separately. No account or borrow checks are made. Skip a gap through the trigger. In a paper exercise, record the chosen levels when the trigger is reached. A later screen refresh creates new scenarios and does not manage an existing trade.
4. The distance to the stop is the largest of two ticks, one third of the observed range or 0.5% of entry, rounded up to a tick. The target models at least twice the loss after estimated costs. Shares round down to whole lots under the risk and allocation limits and 0.1% of session volume. All ideas are independent alternatives. Gaps, slippage, fees and liquidity can result in larger losses. No orders or automatic exits are sent.

### Ranking method

All valid quotes use the same snapshot rules. Daily price change relative to the prior close, move from the open and distance from the broker average contribute up to 25, 20 and 20 signed points respectively. These contributions saturate at moves of 3%, 2% and 1.2%. Location in the session range contributes −25 to +25. Turnover adds up to 10 points in the direction of the total, reaching the maximum at ₹50 crore. The strongest absolute scores rank first on each side, with turnover and symbol breaking ties. Scores do not measure the probability of success.

Eligibility requires regular EQ, a price of at least ₹20, turnover of at least ₹5 crore, agreement among the four directional inputs, an absolute score of at least 55 and a price in the outer 30% of the range. Extreme moves, outdated quotes, uncertain trading increments and plans outside the quoted price bands are excluded. An incomplete scan explicitly reports missing coverage.

Market overview and Trading copilot retain the smaller Upstox dashboard with daily history. Full-market rankings use Upstox session snapshots only. Strategy lab, paper portfolio, risk, news and alerts retain the synthetic replay. NSE market, Daily plans and Swing research retain their separate NSE data sources.

## Connection options

Use the configured server token for the dashboard and full scan. For a replacement session run `npm.cmd run upstox` and paste the token at the hidden prompt. A local `UPSTOX_ANALYTICS_TOKEN` setting is also supported. Keep credentials private and out of shared files and screenshots.

Without a server token, Connections supports a temporary tab session for single-stock checks. It clears on page reload or disconnect and expires after 30 idle minutes. Optional account reads are separate from quote checks. Authentication or provider failures will not substitute replay data into the broker feed.

See the Upstox [instrument directory](https://upstox.com/developer/api-documentation/instruments/), [quotes](https://upstox.com/developer/api-documentation/get-full-market-quote/) and [Analytics Token](https://upstox.com/developer/api-documentation/analytics-token/) guides.
