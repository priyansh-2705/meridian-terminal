"use client";
import StockIcon from "./StockIcon";
import { latest, usePrices } from "../lib/livePrices";
import { useEffect, useState } from "react";
import { RefreshCw, Search, Activity, ScanLine } from "lucide-react";
import { api, num, signed } from "../lib/types";
import { currentSession, upstoxFetch, type UpstoxQuote } from "./UpstoxPanel";
import styles from "./MarketCheck.module.css";

const format = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  day: "2-digit",
  month: "short",
  hourCycle: "h23",
});
function when(t: number | string | null) {
  return t
    ? format.format(new Date(typeof t === "number" ? t * 1000 : t))
    : "Time unavailable";
}
const price = (p: number | null) =>
  p == null
    ? "—"
    : "₹" +
      num(
        p,
        Number.isInteger(p * 100)
          ? 2
          : Math.min(4, Math.max(2, (String(p).split(".")[1] || "").length)),
      );
type Row = {
  symbol: string;
  series: string;
  price: number;
  trade: number | null;
  volume: number | null;
  pct: number | null;
  status: string;
};
type Board = {
  total: number;
  processed: number;
  busy: boolean;
  completed?: number;
  error?: string;
  rows: Row[];
};
const link = (symbol: string) =>
  "#market-check?symbol=" + encodeURIComponent(symbol);
function useClock() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}
function ageLabel(status: string, trade: number | null, now: number) {
  if (status !== "Recent") return status;
  if (!trade) return "Time unavailable";
  return now - trade * 1000 > 60000 ? "Stale" : "Recent";
}
function Detail({ symbol }: { symbol: string }) {
  const now = useClock();
  const feed = usePrices();
  const [snapshot, setQuote] = useState<UpstoxQuote | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [tick, setTick] = useState(0);
  const [frozen, freeze] = useState<UpstoxQuote | null>(null),
    [observed, setObserved] = useState("");
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function read() {
      const started = Date.now();
      if (document.visibilityState === "visible") {
        setBusy(true);
        try {
          const q = await upstoxFetch<UpstoxQuote>(
            "quote?symbol=" + encodeURIComponent(symbol),
            currentSession(),
          );
          if (q.symbol !== symbol || q.exchange !== "NSE")
            throw Error("Quote did not match this NSE symbol.");
          if (active) {
            setQuote(q);
            setError("");
          }
        } catch (e) {
          if (active) {
            setError((e as Error).message);
            setQuote(null);
          }
        } finally {
          if (active) setBusy(false);
        }
      }
      if (active)
        timer = setTimeout(
          read,
          Math.max(
            100,
            (currentSession() ? 2000 : 8000) - (Date.now() - started),
          ),
        );
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [symbol, tick]);
  const update =
    snapshot && !currentSession()
      ? latest(
          feed,
          symbol,
          snapshot.trade ? Date.parse(snapshot.trade) / 1000 : null,
        )
      : null;
  const quote =
    snapshot && update
      ? {
          ...snapshot,
          price: update.price,
          status: update.status,
          trade: new Date(update.trade * 1000).toISOString(),
          retrieved: new Date(feed.checked).toISOString(),
        }
      : snapshot;
  const trade = quote?.trade ? Date.parse(quote.trade) / 1000 : null;
  const status = quote ? ageLabel(quote.status, trade, now) : "";
  const difference =
    frozen && Number(observed) > 0 && Number.isFinite(+observed)
      ? +(frozen.price - Number(observed)).toFixed(4)
      : null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(symbol)}><StockIcon symbol={symbol}/>{symbol} · NSE ↗</a>
        </h2>
        <button
          className="secondary compact"
          disabled={busy}
          onClick={() => setTick(tick + 1)}
        >
          <RefreshCw size={13} />
          {busy ? "Checking…" : "Refresh"}
        </button>
      </div>
      {error && (
        <div role="alert" className="error">
          {error} <a href="#connections">Open Connections</a>
        </div>
      )}
      {quote && (
        <div className={styles.detail}>
          <div className={styles.hero}>
            <div>
              <small>
                {update ? "● Last traded price" : "Last traded price"}
              </small>
              <strong>{price(quote.price)}</strong>
              <span className={status === "Recent" ? "pos" : styles.amber}>
                {status}
              </span>
            </div>
            <div>
              <small>Last trade · IST</small>
              <b>{when(quote.trade)}</b>
              <small>{update ? "Checked · IST" : "Retrieved · IST"}</small>
              <b>{when(quote.retrieved)}</b>
            </div>
            <div>
              <small>Instrument ID</small>
              <b>{quote.instrumentKey}</b>
              <small>Snapshot volume</small>
              <b>{quote.volume == null ? "—" : num(quote.volume, 0)}</b>
            </div>
          </div>
          <div className={styles.values}>
            {[
              ["Open", quote.open],
              ["High", quote.high],
              ["Low", quote.low],
              ["Previous close", quote.close],
            ].map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <b>{price(v as number | null)}</b>
              </div>
            ))}
          </div>
          <div className={styles.controls}>
            <button
              className="primary"
              onClick={() => {
                freeze({ ...quote, status });
                setObserved("");
              }}
            >
              {frozen ? "Capture again" : "Capture price"}
            </button>
            <span>
              Capture the price, then enter the NSE LTP you saw in Upstox at the
              same time.
            </span>
          </div>
        </div>
      )}
      {frozen && (
        <div className={styles.comparison}>
          <div>
            <small>
              Captured · {frozen.status} · {when(frozen.retrieved)} IST
            </small>
            <b>
              {symbol} {price(frozen.price)}
            </b>
          </div>
          <label>
            <small>Upstox app price (₹)</small>
            <input
              autoFocus
              type="number"
              min="0"
              step="any"
              value={observed}
              onChange={(e) => setObserved(e.target.value)}
              placeholder="Enter LTP"
            />
          </label>
          <div aria-live="polite">
            <small>Captured minus app</small>
            <b className={difference === 0 ? "pos" : styles.amber}>
              {difference === null
                ? "—"
                : difference === 0
                  ? "Exact match"
                  : (difference > 0 ? "+" : "") + price(difference)}
            </b>
          </div>
          <button className="textbtn" onClick={() => freeze(null)}>
            Clear
          </button>
        </div>
      )}
    </section>
  );
}
function Coverage() {
  const feed = usePrices();
  const [board, setBoard] = useState<Board | null>(null),
    [error, setError] = useState(""),
    [filter, setFilter] = useState(""),
    [page, setPage] = useState(0),
    [sort, setSort] = useState("Symbol"),
    [recent, setRecent] = useState(false);
  const now = useClock();
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      let wait = 10000;
      if (document.visibilityState === "visible") {
        try {
          const data = await api<Board>("upstox/board");
          if (data.busy) wait = 2500;
          if (active) {
            setBoard(data);
            setError("");
          }
        } catch (e) {
          if (active) {
            setError((e as Error).message);
            setBoard(null);
          }
        }
      }
      if (active) timer = setTimeout(poll, wait);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  const rows = (board?.rows ?? []).map((q) => {
    const t = latest(feed, q.symbol, q.trade);
    return {
      ...q,
      streamed: !!t,
      price: t?.price ?? q.price,
      pct: t?.pct ?? q.pct,
      trade: t?.trade ?? q.trade,
      status: ageLabel(t?.status ?? q.status, t?.trade ?? q.trade, now),
    };
  });
  const fresh = rows.filter((q) => q.status === "Recent");
  const filtered = (recent ? fresh : rows).filter((q) =>
    q.symbol.includes(filter.trim().toUpperCase()),
  );
  if (sort !== "Symbol")
    filtered.sort((a, b) =>
      a.pct == null
        ? 1
        : b.pct == null
          ? -1
          : (a.pct - b.pct) * (sort === "Top gains" ? -1 : 1),
    );
  const last = Math.max(0, Math.ceil(filtered.length / 20) - 1),
    index = Math.min(last, page);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <ScanLine />
          NSE cash scan
        </h2>
        <span className="quiet-tag">{board?.busy ? "Scanning…" : "1 min"}</span>
      </div>
      {error && <div className="error">{error}</div>}
      {board && (
        <div className={styles.detail}>
          {board.busy && (
            <div role="status">
              Checking {num(board.processed, 0)} of{" "}
              {board.total ? num(board.total, 0) : "…"} instruments…{" "}
              {board.completed ? "Showing the previous scan below." : ""}
            </div>
          )}
          {!!board.completed && (
            <>
              <div className={styles.controls}>
                <b>
                  {num(rows.length, 0)} / {num(board.total, 0)} returned
                </b>
                <span className="pos">{num(fresh.length, 0)} recent</span>
                <span>{when(board.completed ?? null)} IST</span>
              </div>
              {board.error && <p className="error">{board.error}</p>}
              {board.total > rows.length && (
                <p className={styles.amber}>
                  {board.total - rows.length} missing or rejected{" "}
                  {board.total - rows.length === 1 ? "quote" : "quotes"}.
                  Coverage is incomplete.
                </p>
              )}
            </>
          )}
          <div className={styles.controls}>
            <input
              aria-label="Filter market"
              value={filter}
              placeholder="Filter symbols"
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            />
            <select
              aria-label="Sort quotes"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(0);
              }}
            >
              {["Symbol", "Top gains", "Top losses"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <label>
              <input
                type="checkbox"
                checked={recent}
                onChange={(e) => {
                  setRecent(e.target.checked);
                  setPage(0);
                }}
              />{" "}
              Recent trades only
            </label>
          </div>
          {!!board.completed && (
            <>
              <div className="scroll-table">
                <table>
                  <thead>
                    <tr>
                      {[
                        "NSE symbol",
                        "Series",
                        "LTP",
                        "Day %",
                        "Volume",
                        "Last trade · IST",
                        "Status",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(index * 20, index * 20 + 20).map((r) => (
                      <tr key={r.symbol}>
                        <td>
                          <a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(r.symbol)}>
                            <StockIcon symbol={r.symbol}/>{r.symbol}
                          </a>
                        </td>
                        <td>{r.series}</td>
                        <td>
                          {r.streamed && <span className="pos">● </span>}
                          {price(r.price)}
                        </td>
                        <td
                          className={
                            r.pct == null ? "" : r.pct >= 0 ? "pos" : "neg"
                          }
                        >
                          {r.pct == null ? "—" : signed(r.pct) + "%"}
                        </td>
                        <td>{r.volume == null ? "—" : num(r.volume, 0)}</td>
                        <td>{when(r.trade)}</td>
                        <td
                          className={
                            r.status === "Recent" ? "pos" : styles.amber
                          }
                        >
                          {r.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.controls}>
                <span>
                  {filtered.length}{" "}
                  {filtered.length === 1 ? "match" : "matches"}
                </span>
                <button
                  className="secondary compact"
                  disabled={!index}
                  onClick={() => setPage(index - 1)}
                >
                  Previous
                </button>{" "}
                {index + 1} / {last + 1}{" "}
                <button
                  className="secondary compact"
                  disabled={index >= last}
                  onClick={() => setPage(index + 1)}
                >
                  Next
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
export default function MarketCheck({
  initial,
  configured,
}: {
  initial: string;
  configured: boolean;
}) {
  const symbol = initial || "RELIANCE";
  const [value, setValue] = useState(symbol);
  return (
    <div className={styles.wrap}>
      <form
        className={styles.controls}
        onSubmit={(e) => {
          e.preventDefault();
          location.hash = link(value.trim().toUpperCase());
        }}
      >
        <input
          aria-label="NSE trading symbol"
          required
          pattern="[A-Za-z0-9][A-Za-z0-9&.\-]{0,29}"
          maxLength={30}
          value={value}
          onChange={(e) => setValue(e.target.value.toUpperCase())}
        />
        <button className="primary">
          <Search size={14} />
          Check price
        </button>
        {configured && (
          <a className="secondary compact" href="#opportunities">
            Ranked buy &amp; sell plans
          </a>
        )}
        {["RELIANCE", "INFY", "HDFCBANK", "TCS"].map((s) => (
          <a key={s} className="secondary compact" href={link(s)}>
            {s}
          </a>
        ))}
      </form>
      <Detail key={symbol} symbol={symbol} />
      <p className="hint">
        Recent means a trade within 60 seconds during regular hours, 09:15–15:30
        IST. Prices can move between snapshots. An older trade may reflect low
        activity. Check the symbol, time and series before comparing.
      </p>
      {configured ? (
        <Coverage />
      ) : (
        <div className="panel pad">
          Start with <code>npm.cmd run upstox</code> for the full NSE scan, or
          use{" "}
          <a className="symbol-btn" href="#connections">
            Connections
          </a>{" "}
          for a single-stock check.
        </div>
      )}
    </div>
  );
}
