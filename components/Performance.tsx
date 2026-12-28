"use client";
import { clock, money, num, signed, type Snapshot } from "../lib/types";
import { Spark } from "./visuals";
export function Performance({ s }: { s: Snapshot }) {
  const p = s.portfolio,
    history = s.performance;
  const sectors = new Map<string, number>();
  p.positions.forEach((h) =>
    sectors.set(h.sector, (sectors.get(h.sector) || 0) + h.value),
  );
  const start = history[0],
    end = history.at(-1);
  // Unit-free benchmark return and cash P&L stay distinct when holdings are contributed.
  return (
    <div className="pad form-stack">
      <h3>Session performance</h3>
      {start && end ? (
        <>
          <div className="metric-grid">
            <div>
              <small>Paper P&amp;L</small>
              <b>{money(end.pnl)}</b>
            </div>
            <div>
              <small>NIFTY 50 movement</small>
              <b>{signed((end.benchmark / start.benchmark - 1) * 100)}%</b>
            </div>
            <div>
              <small>Observed period</small>
              <b>
                {clock(start.time)}–{clock(end.time)}
              </b>
            </div>
          </div>
          <div className="equity-spark">
            <Spark
              values={history.map((h) => h.pnl)}
              positive={end.pnl >= start.pnl}
              fill
            />
          </div>
        </>
      ) : (
        <p className="hint">
          Advance replay to record the first portfolio observations.
        </p>
      )}
      <h3>Sector allocation</h3>
      {[...sectors, ["Cash", p.cash] as [string, number]].map(
        ([sector, value]) => (
          <div className="ticket-quote" key={sector}>
            <span>{sector}</span>
            <b>
              {money(value)} · {num((value / p.equity) * 100, 1)}%
            </b>
          </div>
        ),
      )}
    </div>
  );
}
