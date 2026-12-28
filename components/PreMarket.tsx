"use client";
import StockIcon from "./StockIcon";
import { Sunrise } from "lucide-react";
import { useEffect, useState } from "react";
import { api, clock, num, type Snapshot } from "../lib/types";
type Hypothesis = {
  symbol: string;
  bias: string;
  level: number;
  rangeRank: number;
  close: number;
  status: string;
  confirmedAt: number | null;
  observedAt?: number;
  invalidatedAt: number | null;
};
export function PreMarket({
  s,
  pick,
}: {
  s: Snapshot;
  pick: (symbol: string) => void;
}) {
  const live = s.source.includes("Upstox");
  const [session, setSession] = useState("");
  const [rows, setRows] = useState<Hypothesis[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    api<{ rows: Hypothesis[]; session?: string; coverage?: number }>(
      "premarket",
    )
      .then((x) => {
        if (active) {
          setSession(
            x.session ? x.session + " · " + x.coverage + " stocks" : "",
          );
          setRows(x.rows);
          setError("");
        }
      })
      .catch((e) => {
        if (active) {
          setRows([]);
          setSession("");
          setError(e.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [s.cursor, s.revision]);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <Sunrise />
          Pre-market briefing
        </h2>
        <span className="quiet-tag">
          {live ? session || "Upstox" : "18 Feb 2025 · 09:15 IST"}
        </span>
      </div>
      <div className="pad form-stack">
        {live ? (
          <p className="body-copy">
            Based on the previous session’s Upstox daily candle. A close in the
            top or bottom 30% sets the bias. After open, the latest trade is
            compared with that high or low. This does not confirm a breakout.{" "}
            {!loading && !error && !rows.length && "No qualifying stocks."}
          </p>
        ) : (
          <>
            <p className="body-copy">
              Ranked from the prior synthetic session. A close in the outer 30%
              of its range sets the directional hypothesis. Confirmation
              requires a close beyond that range on at least 1.5× trailing
              volume. A subsequent close back inside invalidates it.
            </p>
            <p className="hint">
              Overnight news, global indices, FX, commodities and economic
              events have no connected point-in-time source for this replay.
            </p>
          </>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {loading ? (
        <p className="empty">Loading session report…</p>
      ) : (
        <div className="scroll-table">
          <table>
            <thead>
              <tr>
                {[
                  "Rank",
                  "Instrument",
                  "Hypothesis",
                  "Prior close",
                  "Break level",
                  "Range percentile",
                  "After open",
                  "Update IST",
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.symbol}>
                  <td>{i + 1}</td>
                  <td>
                    <button
                      className="symbol-btn"
                      onClick={() => pick(r.symbol)}
                    >
                      <StockIcon symbol={r.symbol}/>{r.symbol}
                    </button>
                  </td>
                  <td className={r.bias === "Bullish" ? "pos" : "neg"}>
                    {r.bias}
                  </td>
                  <td>{num(r.close)}</td>
                  <td>{num(r.level)}</td>
                  <td>{num(r.rangeRank, 1)}%</td>
                  <td>{r.status}</td>
                  <td>
                    {r.observedAt
                      ? clock(r.observedAt)
                      : r.invalidatedAt || r.confirmedAt
                        ? clock((r.invalidatedAt || r.confirmedAt)!)
                        : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
