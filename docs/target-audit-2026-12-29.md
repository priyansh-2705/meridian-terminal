# Meridian paper research · 29 December 2026

## Decision

Keep automatic forward momentum on its original exit policy and retain existing stops. Adaptive intraday and swing ideas are experimental. The replay gives no basis for increasing leverage. Review timed exits, transaction costs and actual fills before comparing profit.

## Replay on data saved through 28 December

| Intraday, first-seen ideas | Eligible | Triggered | Stop | Target | Timed | Mean net per trigger |
|---|---:|---:|---:|---:|---:|---:|
| Original | 700 | 455 | 186 | 56 | 213 | −0.335% |
| Adaptive | 44 | 31 | 16 | 3 | 12 | −0.559% |

The scans began around 09:40 IST. Both variants use the first eligible sampled price after the trigger and the same revised estimated fees. Observations roughly a minute apart can miss events. The original study omitted some brokerage. This replay only covers saved candidates, not every rejected stock. First-seen results are alternatives and cannot be summed. The archive lacks complete bid and ask paths, so live spread and fill costs may be worse.

| Swing portfolio | Positions taken | Net return | Net rupees |
|---|---:|---:|---:|
| Original momentum with NIFTY filter | 24 | +11.46% | +24,071.92 |
| Adaptive momentum with NIFTY filter | 25 | −3.34% | −7,008.41 |
| Original recovery | 58 | −12.88% | −27,037.84 |
| Adaptive recovery | 27 | +3.52% | +7,384.57 |

Each run starts independently with INR 210,000 and six slots. Historical next-open entries differ from the running forward engine. The test uses 2,467 cached files, a trailing split per symbol, surviving listings, simulated costs and no intraday portfolio marks. These windows have been inspected before. The results are neither realised P&L nor independent evidence of an edge. Changes in trade selection, timing and capital availability all affect the result.

## What changed

- Intraday targets use the smaller of a remaining-time estimate, unused historical daily range, exchange band, nearby 20, 60 and up to 250-session extremes, and twice stop distance. A trigger alone cannot establish a breakout. History shorter than 250 sessions uses the available window, with at least 60 completed sessions required.
- The 1.10 intraday and 1.25 swing net reward-to-risk minimums and range multipliers are research choices. Never tighten the stop solely to pass a filter. The split intraday shortlist caps combined modelled risk at 2%. Gaps can exceed that cap.
- Swing upside uses previous highs, ATR scaled by holding period and the 75th percentile of past high excursions when enough windows exist. Those windows overlap. Recovery also respects EMA20. Projected targets do not measure the chance of arriving before a stop.
- The journal separates observed fills, timed exits and estimated fees. Automatic entries need a completed previous-session NIFTY observation and stock data. The portfolio session mark is a snapshot, not an exchange closing auction.

## Reproduction

Run `.venv\Scripts\python.exe -B -m scripts.audit_targets 2026-12-28` from the repository. Use the original unfiltered archive for that day. Future captures containing only qualifying ideas cannot reconstruct rejected candidates. Keep future sessions separate and avoid reselecting parameters on each new day.

## Sources

- [NSE price bands](https://betanseapi.nseindia.com/static/products-services/equity-market-price-bands)
- [Upstox published charges](https://upstox.com/brokerage-charges/)
- [George and Hwang on the 52-week high and momentum](https://onlinelibrary.wiley.com/doi/full/10.1111/j.1540-6261.2004.00695.x)
- [Andersen and Bollerslev on intraday volatility patterns](https://finance.martinsewell.com/stylized-facts/volatility/AndersenBollerslev1997b.pdf)
- [Harvey, Liu and Zhu on multiple testing](https://www.nber.org/papers/w20592)
