"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api, money, num, signed } from "../lib/types";

type Snapshot = {
  source: "Groww";
  exchange: "NSE";
  symbol: string;
  price: number;
  changePct: number | null;
  volume: number | null;
  lastTradeMs: number | null;
  fetchedMs: number;
  freshness: "Fresh" | "Stale" | "Unknown";
};

const ist = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "medium",
  hour12: false,
});

function QuoteReadout({ quote }: { quote: Snapshot }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(
      () => setElapsed(performance.now() - start),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  const stale =
    quote.lastTradeMs !== null &&
    quote.fetchedMs + elapsed - quote.lastTradeMs > 60000;
  const freshness = stale ? "Stale" : quote.freshness;
  return (
    <div role="status" className="groww-result">
      <div className="ticket-quote">
        <strong>
          {quote.source} · {quote.exchange} · {quote.symbol}
        </strong>
        <span className={freshness === "Fresh" ? "pos" : ""}>{freshness}</span>
      </div>
      <div className="metric-grid">
        <div>
          <small>Last price</small>
          <b>{money(quote.price)}</b>
        </div>
        <div>
          <small>Day change</small>
          <b>
            {quote.changePct === null ? "—" : signed(quote.changePct) + "%"}
          </b>
        </div>
        <div>
          <small>Volume</small>
          <b>{quote.volume === null ? "—" : num(quote.volume, 0)}</b>
        </div>
      </div>
      <p>
        Last trade ·{" "}
        {quote.lastTradeMs
          ? ist.format(quote.lastTradeMs) + " IST"
          : "Time unavailable"}
      </p>
      <p>Retrieved · {ist.format(quote.fetchedMs)} IST</p>
    </div>
  );
}

export function GrowwQuote({
  configured,
  symbols,
}: {
  configured: boolean;
  symbols: string[];
}) {
  const [symbol, setSymbol] = useState(symbols[0]);
  const [quote, setQuote] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function checkQuote() {
    setBusy(true);
    setQuote(null);
    setError("");
    try {
      setQuote(await api<Snapshot>("connections/groww/" + symbol));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="list-item" aria-label="Groww quotes">
      <span className="quiet-tag">
        {configured ? "Credentials loaded" : "Unconfigured"}
      </span>
      <h3>Groww · NSE cash</h3>
      <p>
        Read-only quote snapshots. Charts, signals and paper orders use the
        synthetic replay.
      </p>
      {!configured ? (
        <p>
          Start Meridian with <code>npm.cmd run groww</code> and enter the key
          and secret at the private terminal prompts.
        </p>
      ) : (
        <>
          <div className="suggestions mt-3">
            <select
              aria-label="Groww instrument"
              value={symbol}
              disabled={busy}
              onChange={(e) => {
                setSymbol(e.target.value);
                setQuote(null);
                setError("");
              }}
            >
              {symbols.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <button className="primary" disabled={busy} onClick={checkQuote}>
              <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
              {busy ? "Checking…" : "Check Groww quote"}
            </button>
          </div>
          {error && (
            <p className="error mt-3" role="alert">
              {error}
            </p>
          )}
          {quote && <QuoteReadout quote={quote} />}
        </>
      )}
    </section>
  );
}
