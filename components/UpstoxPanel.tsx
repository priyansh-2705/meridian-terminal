"use client";

import { KeyRound, RefreshCw, Unplug } from "lucide-react";
import { useState } from "react";
import { money, num, signed } from "../lib/types";

export type UpstoxQuote = {
  status: string;
  close: number | null;
  source: string;
  exchange: string;
  instrumentKey: string;
  symbol: string;
  price: number;
  change: number | null;
  volume: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  trade: string | null;
  retrieved: string;
};

type UpstoxHistory = {
  source: string;
  symbol: string;
  instrumentKey: string;
  unit: string;
  interval: number;
  count: number;
  from: string | null;
  to: string | null;
  retrieved: string;
  bars: {
    time: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
};

type UpstoxAccount = {
  funds?: { available: number; used: number | null };
  holdings?: {
    symbol: string;
    quantity: number;
    average: number | null;
    last: number | null;
    pnl: number | null;
  }[];
  positions?: {
    symbol: string;
    product: string;
    quantity: number;
    last: number | null;
    pnl: number | null;
  }[];
  errors: Record<string, string>;
  retrieved: string;
};

const ist = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "medium",
  hour12: false,
});

let tabSession = "";
export const currentSession = () => tabSession;
export async function upstoxFetch<T>(
  path: string,
  session: string,
  opts?: RequestInit,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (session) headers["X-Upstox-Session"] = session;
  if (opts?.body) headers["Content-Type"] = "text/plain";
  const r = await fetch("/api/upstox/" + path, {
    ...opts,
    cache: "no-store",
    headers,
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.detail || "Upstox request failed");
  return data;
}

export function UpstoxPanel({ configured }: { configured: boolean }) {
  const [session, setSession] = useState(currentSession);
  const [tokenInput, setTokenInput] = useState("");
  const [symbol, setSymbol] = useState("RELIANCE");
  const [months, setMonths] = useState(6);
  const [quote, setQuote] = useState<UpstoxQuote | null>(null);
  const [history, setHistory] = useState<UpstoxHistory | null>(null);
  const [account, setAccount] = useState<UpstoxAccount | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const active = configured || Boolean(session);

  async function connect() {
    if (!tokenInput.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await upstoxFetch<{ session: string; quote: UpstoxQuote }>(
        "connect",
        session,
        { method: "POST", body: tokenInput.trim() },
      );
      tabSession = res.session;
      setSession(res.session);
      setQuote(res.quote);
      setTokenInput("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      if (session) await upstoxFetch("disconnect", session, { method: "POST" });
    } catch {
      // ignore
    } finally {
      tabSession = "";
      setSession("");
      setQuote(null);
      setHistory(null);
      setAccount(null);
      setBusy(false);
    }
  }

  async function fetchQuote() {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return;
    setBusy(true);
    setError("");
    setQuote(null);
    try {
      setQuote(
        await upstoxFetch<UpstoxQuote>(
          "quote?symbol=" + encodeURIComponent(sym),
          session,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function fetchHistory() {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return;
    setBusy(true);
    setError("");
    setHistory(null);
    try {
      setHistory(
        await upstoxFetch<UpstoxHistory>(
          `history?symbol=${encodeURIComponent(sym)}&unit=days&interval=1&months=${months}`,
          session,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function fetchAccount() {
    setBusy(true);
    setError("");
    setAccount(null);
    try {
      setAccount(await upstoxFetch<UpstoxAccount>("account", session));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="list-item" aria-label="Upstox Analytics Token">
      <span className="quiet-tag">
        {configured
          ? "Token loaded (env)"
          : session
            ? "Session active (in-memory)"
            : "Read-only ready"}
      </span>
      <h3>Upstox · Analytics Token (V2/V3)</h3>
      <p>
        Strictly read-only quotes, V3 historical candles and optional account
        reads. Meridian has no Upstox order routes. A tab connection enables
        single-stock checks. Start with the terminal prompt for dashboard and
        market-wide data.
      </p>

      {active && (
        <a className="secondary compact" href="#market-check">
          Compare NSE prices
        </a>
      )}
      {!active ? (
        <div className="form-stack mt-3">
          <p className="hint">
            Option A: start Meridian with <code>npm.cmd run upstox</code> for a
            hidden terminal prompt. Option B: paste your token below for a
            per-tab in-memory session (cleared on refresh or disconnect).
          </p>
          <div className="suggestions">
            <input
              type="password"
              aria-label="Upstox Analytics Token"
              placeholder="Paste Upstox Analytics Token…"
              autoComplete="off"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
            />
            <button
              className="primary compact"
              disabled={busy || !tokenInput.trim()}
              onClick={connect}
            >
              <KeyRound size={14} />
              {busy ? "Verifying…" : "Connect"}
            </button>
          </div>
        </div>
      ) : (
        <div className="form-stack mt-3">
          <div className="suggestions">
            <input
              aria-label="Upstox symbol"
              placeholder="RELIANCE, INDOTECH, AMBUJACEM…"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            />
            <select
              aria-label="Upstox history range"
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
            >
              <option value={3}>3M</option>
              <option value={6}>6M</option>
              <option value={12}>12M</option>
              <option value={24}>24M</option>
            </select>
            <button
              className="secondary compact"
              disabled={busy}
              onClick={fetchQuote}
            >
              <RefreshCw size={13} />
              Quote
            </button>
            <button
              className="secondary compact"
              disabled={busy}
              onClick={fetchHistory}
            >
              V3 Candles
            </button>
            <button
              className="secondary compact"
              disabled={busy}
              onClick={fetchAccount}
            >
              Account
            </button>
            {session && (
              <button
                className="secondary compact"
                disabled={busy}
                onClick={disconnect}
              >
                <Unplug size={13} />
                Disconnect
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="error mt-2">
          {error}
        </p>
      )}

      {quote && (
        <div role="status" className="groww-result">
          <div className="ticket-quote">
            <strong>
              {quote.source} · {quote.exchange} · {quote.symbol}
            </strong>
            <span className="muted mono">{quote.instrumentKey}</span>
          </div>
          <div className="metric-grid">
            <div>
              <small>Last price</small>
              <b>{money(quote.price)}</b>
            </div>
            <div>
              <small>Net change</small>
              <b
                className={
                  quote.change !== null && quote.change < 0 ? "neg" : "pos"
                }
              >
                {quote.change === null ? "—" : signed(quote.change)}
              </b>
            </div>
            <div>
              <small>Volume</small>
              <b>{quote.volume === null ? "—" : num(quote.volume, 0)}</b>
            </div>
            <div>
              <small>O / H / L</small>
              <b>
                {quote.open ? num(quote.open) : "—"} /{" "}
                {quote.high ? num(quote.high) : "—"} /{" "}
                {quote.low ? num(quote.low) : "—"}
              </b>
            </div>
          </div>
          <p>
            Last trade ·{" "}
            {quote.trade
              ? ist.format(new Date(quote.trade)) + " IST"
              : "Unavailable"}{" "}
            · Retrieved {quote.retrieved}
          </p>
        </div>
      )}

      {history && (
        <div role="status" className="groww-result">
          <div className="ticket-quote">
            <strong>
              {history.source} · {history.symbol} ({history.count} bars)
            </strong>
            <span className="muted mono">
              {history.from?.slice(0, 10)} → {history.to?.slice(0, 10)}
            </span>
          </div>
          {history.bars.length > 0 && (
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Open</th>
                    <th>High</th>
                    <th>Low</th>
                    <th>Close</th>
                    <th>Volume</th>
                  </tr>
                </thead>
                <tbody>
                  {history.bars
                    .slice(-5)
                    .reverse()
                    .map((b) => (
                      <tr key={b.time}>
                        <td className="mono">{b.time.slice(0, 10)}</td>
                        <td className="mono">{num(b.open)}</td>
                        <td className="mono">{num(b.high)}</td>
                        <td className="mono">{num(b.low)}</td>
                        <td className="mono">{num(b.close)}</td>
                        <td className="mono">{num(b.volume, 0)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {account && (
        <div role="status" className="groww-result">
          <div className="ticket-quote">
            <strong>Upstox Account (read-only)</strong>
            <span className="muted mono">{account.retrieved}</span>
          </div>
          {account.funds && (
            <p>
              Equity margin available: <b>{money(account.funds.available)}</b> ·
              Used:{" "}
              <b>
                {account.funds.used === null ? "—" : money(account.funds.used)}
              </b>
            </p>
          )}
          {account.holdings && (
            <p>
              Holdings returned: <b>{account.holdings.length}</b>
            </p>
          )}
          {account.positions && (
            <p>
              Positions returned: <b>{account.positions.length}</b>
            </p>
          )}
          {Object.entries(account.errors).map(([k, v]) => (
            <p key={k} className="hint">
              {k}: {v}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
