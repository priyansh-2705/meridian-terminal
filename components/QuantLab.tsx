"use client";
import {TickPrice} from "./TickPrice";
import StockIcon from "./StockIcon";

import { useEffect, useState } from "react";
import { Activity, BarChart3, ShieldAlert } from "lucide-react";
import { money, num, signed } from "../lib/types";
import { latest, quoteTime, usePrices } from "../lib/livePrices";
import css from "./MarketPlans.module.css";

type BudgetLike = {
  bracket: "short" | "swing" | "medium" | "long" | "custom";
  minDays: number;
  maxDays: number;
  capital: number;
  risk: number;
  allocation: number;
  slippageBps: number;
};

type Summary = {
  trades: number;
  wins: number;
  winRate: number | null;
  avgNetPct: number;
  medianNetPct: number;
  profitFactor: number | null;
  expectancyRs: number;
  avgDays: number;
  gapStops: number;
  totalFees: number;
  sharpeProxy: number | null;
  maxConsecLosses: number;
};

type BucketRow = Summary & { bucket: string };

type MonteCarlo = {
  trials: number;
  tradesPerPath: number;
  allocationPct: number;
  medianReturnPct: number;
  p05ReturnPct: number;
  p95ReturnPct: number;
  medianMaxDrawdownPct: number;
  p95MaxDrawdownPct: number;
  p99MaxDrawdownPct: number;
  medianWorstStreak: number;
  p95WorstStreak: number;
};

type PortfolioSim = {
  startingCapital: number;
  endingEquity: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  maxSlots: number;
  tradesTaken: number;
  signalsSkippedNoCash: number;
  maxConcurrent: number;
  winRate: number | null;
  profitFactor: number | null;
  totalFees: number;
  oosTradesTaken: number;
  oosNetRs: number;
};

type SectorRow = {
  index: string;
  close: number;
  ret20Pct: number | null;
  rsVsNifty20: number | null;
  aboveEma50: boolean;
  asof: string;
};

type ExperimentRow = {
  name: string;
  tradesAll: number;
  winRateAll: number | null;
  avgNetAll: number;
  pfAll: number | null;
  tradesOOS: number;
  winRateOOS: number | null;
  avgNetOOS: number;
  pfOOS: number | null;
  portfolioNetPct: number;
  portfolioDDPct: number;
  portfolioOOSRs: number;
  portfolioTrades: number;
};

type ExperimentReport = {
  cacheDate: string;
  strategy: string;
  bracket: string;
  stocksTested: number;
  sectors: SectorRow[];
  experiments: ExperimentRow[];
  warning: string;
};

type SymbolEvent = {
  title: string;
  source: string;
  published: string;
  url: string;
  tags: string[];
};

type EventsReport = {
  symbol: string;
  source: string;
  count?: number;
  tags: string[];
  items: SymbolEvent[];
  error: string | null;
};

type CalibrationReport = {
  cacheDate: string;
  strategy: "momentum" | "mean_reversion";
  label: string;
  minDays: number;
  maxDays: number;
  stopAtrMult: number;
  cachedAvailable: number;
  stocksTested: number;
  stocksSkipped: number;
  timeInMarketPct: number;
  overall: Summary;
  inSample: Summary;
  outOfSample: Summary;
  calibrationAll: BucketRow[];
  calibrationOOS: BucketRow[];
  scoreEdgeVerdict: string;
  portfolio?: PortfolioSim;
  sectors?: SectorRow[];
  niftyAvailable?: boolean;
  monteCarlo: MonteCarlo | null;
  disclosures: string[];
};

type RecoveryCandidate = {
  symbol: string;
  asof: string;
  price: number;
  score: number;
  conviction: string;
  drawdown60Pct: number;
  high60: number;
  rsi14: number;
  rvol20: number;
  stabilization: string;
  ema20: number;
  aboveEma200: boolean | null;
  entry: number;
  stop: number;
  target: number;
  qty: number;
  value: number;
  netGain: number;
  estLoss: number;
  netRR: number;
  fees: number;
  rsVsNifty20?: number | null;
  warnings: string[];
};

type RecoveryReport = {
  cacheDate: string;
  label: string;
  minDays: number;
  maxDays: number;
  stopAtrMult: number;
  cachedAvailable: number;
  stocksChecked: number;
  skippedJump: number;
  count: number;
  candidates: RecoveryCandidate[];
};

const count = (n: number) => num(n, 0);

export function RecoveryScanner({ budget }: { budget: BudgetLike }) {
  const feed = usePrices();
  function lastPrice(row: RecoveryCandidate) {
    const tick = latest(feed, row.symbol, null);
    return tick?.status === "Recent"
      ? <span title={quoteTime(tick) + " IST"}>● <TickPrice value={tick.price}/></span>
      : <span title="Saved scan price">{money(row.price)}</span>;
  }
  const [data, setData] = useState<RecoveryReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [selected, setSelected] = useState<RecoveryCandidate | null>(null);
  const [minNetRR, setMinNetRR] = useState(0);
  const [minRvol, setMinRvol] = useState(0);
  const [events, setEvents] = useState<EventsReport | null>(null);
  const [evBusy, setEvBusy] = useState(false);

  useEffect(() => {
    setEvents(null);
  }, [selected?.symbol]);

  async function loadEvents(sym: string) {
    setEvBusy(true);
    try {
      const res = await fetch("/api/upstox/symbol-events/" + encodeURIComponent(sym), {
        cache: "no-store",
      });
      const json = await res.json();
      setEvents(json);
    } catch {
      setEvents({ symbol: sym, source: "RSS", tags: [], items: [], error: "Could not load news." });
    } finally {
      setEvBusy(false);
    }
  }

  async function run() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/upstox/recovery-scan", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...budget,
          strategy: "mean_reversion",
          minNetRR,
          minRvol,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw Error(json.detail || "Recovery scan failed.");
      setData(json);
      setSelected(json.candidates?.[0] || null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.wrap}>
      <section className={"panel " + css.summary}>
        <div className={css.cap}>
          <strong>
            <Activity size={17} /> Mean-Reversion / Recovery Scanner (IIFL-style)
          </strong>
          <button className="primary compact" disabled={busy} onClick={run}>
            {busy ? "Scanning cached stocks…" : data ? "Re-run scan" : "Scan recovery setups"}
          </button>
        </div>
        <div className={css.filters} style={{ padding: "8px 0 0" }}>
          <select
            aria-label="Min Net R:R"
            value={minNetRR}
            onChange={(e) => setMinNetRR(Number(e.target.value))}
          >
            <option value={0}>Adaptive · min 1.25:1</option>

            <option value={1.5}>Min 1.5:1 Net R:R</option>
            <option value={2.0}>Min 2.0:1 Net R:R</option>
          </select>
          <select
            aria-label="Min RVOL"
            value={minRvol}
            onChange={(e) => setMinRvol(Number(e.target.value))}
          >
            <option value={0}>Any RVOL</option>
            <option value={1.2}>Min 1.2× RVOL</option>
            <option value={1.5}>Min 1.5× RVOL</option>
          </select>
        </div>
        <p className={css.note}>
          Looks for established liquid stocks down <b>10%–42%</b> from their 60-day high, oversold
          (<b>RSI ≤ 40</b>), showing <b>stabilization</b> (green candle or higher close). Uses
          research target (capped by EMA20, resistance and historical upside) and excludes stocks
          with suspicious &gt;22% split/bonus jumps.
        </p>
        {err && <p className="neg">{err}</p>}
      </section>

      {data && (
        <>
          <section className={"panel " + css.summary}>
            <div className={css.metrics}>
              <div>
                <small>Cached universe</small>
                <b>{count(data.cachedAvailable)}</b>
              </div>
              <div>
                <small>Clean stocks checked</small>
                <b>{count(data.stocksChecked)}</b>
              </div>
              <div>
                <small>Skipped (&gt;22% jump)</small>
                <b>{count(data.skippedJump)}</b>
              </div>
              <div>
                <small>Recovery setups</small>
                <b>{count(data.count)}</b>
              </div>
            </div>
            <p className={css.note}>
              Snapshot date: {data.cacheDate} · Horizon {data.minDays}–{data.maxDays}d · Stop -
              {data.stopAtrMult}× ATR
            </p>
          </section>

          {selected && (
            <article className={"panel " + css.idea + " " + css.buy}>
              <div className={css.cap}>
                <strong>
                  Recovery setup · {selected.symbol} ({selected.asof})
                </strong>
                <span>
                  Setup {selected.score.toFixed(1)}/100 (not prob.) · {selected.conviction}{" "}
                  conviction
                </span>
              </div>
              <div className={css.name}>
                <h2><a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(selected.symbol)} onClick={e=>e.stopPropagation()}><StockIcon symbol={selected.symbol} size={36}/>{selected.symbol}</a></h2>
                <b>{lastPrice(selected)}</b>
                <span className="neg">{signed(selected.drawdown60Pct, 1)}% from 60d high</span>
              </div>
              <div className={css.tags}>
                <span className={css.tag}>{selected.stabilization}</span>
                <span className={css.tag}>RSI {selected.rsi14.toFixed(1)}</span>
                <span className={css.tag}>RVOL {selected.rvol20.toFixed(2)}×</span>
                <span className={css.tag}>
                  {selected.aboveEma200 === true
                    ? "Above EMA200"
                    : selected.aboveEma200 === false
                      ? "Below EMA200"
                      : "EMA200 n/a"}
                </span>
                {selected.warnings.map((w) => (
                  <span key={w} className={css.tag + " " + css.tagWarn}>
                    {w}
                  </span>
                ))}
              </div>
              <div className={css.levels}>
                <div>
                  <small>Ref. entry</small>
                  <b>{money(selected.entry)}</b>
                </div>
                <div>
                  <small>Shares</small>
                  <b>{selected.qty}</b>
                </div>
                <div>
                  <small>Adaptive target</small>
                  <b className="pos">{money(selected.target)}</b>
                </div>
                <div>
                  <small>Stop-loss</small>
                  <b className="neg">{money(selected.stop)}</b>
                </div>
              </div>
              <div className={css.note}>
                Position {money(selected.value)} · Est. loss {money(selected.estLoss)} · Net gain{" "}
                {money(selected.netGain)} · Net R:R <b>{selected.netRR.toFixed(2)}:1</b> · CNC fees{" "}
                {money(selected.fees)}
                {selected.rsVsNifty20 != null
                  ? ` · RS vs NIFTY 20d: ${signed(selected.rsVsNifty20, 1)}%`
                  : ""}
              </div>
              <div style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="secondary compact"
                  disabled={evBusy}
                  onClick={() => loadEvents(selected.symbol)}
                >
                  {evBusy ? "Checking news…" : "Check news & corporate events"}
                </button>
                {events && (
                  <div style={{ marginTop: 8 }}>
                    {events.error && <p className={css.warning}>{events.error}</p>}
                    {events.tags.length > 0 && (
                      <div className={css.tags}>
                        {events.tags.map((t) => (
                          <span key={t} className={css.tag + " " + css.tagWarn}>
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                    {events.items.map((it) => (
                      <p key={it.url + it.title} className={css.note} style={{ marginTop: 4 }}>
                        <a href={it.url} target="_blank" rel="noreferrer">
                          {it.title}
                        </a>{" "}
                        · {it.source}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </article>
          )}

          <section className={"panel " + css.table}>
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    {[
                      "Symbol",
                      "Score",
                      "Price",
                      "60d DD",
                      "RSI",
                      "RVOL",
                      "Stabilization",
                      "Target",
                      "Stop",
                      "Net R:R",
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.candidates.map((c) => (
                    <tr
                      key={c.symbol}
                      className={
                        css.clickableRow +
                        (selected?.symbol === c.symbol ? " " + css.selectedRow : "")
                      }
                      onClick={() => setSelected(c)}
                    >
                      <td>
                        <a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(c.symbol)} onClick={e=>e.stopPropagation()}><StockIcon symbol={c.symbol}/>{c.symbol}</a>
                      </td>
                      <td>
                        {c.score.toFixed(1)}
                        {c.warnings.length > 0 && <span className="neg"> !</span>}
                        <small className={css.scoreSub}>{c.conviction}</small>
                      </td>
                      <td>{lastPrice(c)}</td>
                      <td className="neg">{signed(c.drawdown60Pct, 1)}%</td>
                      <td>{c.rsi14.toFixed(1)}</td>
                      <td>{c.rvol20.toFixed(2)}×</td>
                      <td>{c.stabilization}</td>
                      <td className="pos">{money(c.target)}</td>
                      <td className="neg">{money(c.stop)}</td>
                      <td>{c.netRR.toFixed(2)}:1</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!data.candidates.length && (
              <p className="empty">No clean oversold stabilization setups in current cache.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

type PaperForwardState = {
  enabled: boolean;
  mode: string;
  strategy: string;
  startingCapital: number;
  cash: number;
  equity: number;
  netReturnPct?: number;
  maxDrawdownPct: number;
  totalFees: number;
  maxSlots: number;
  niftyStatus: string | null;
  lastEntryDay: string | null;
  lastCheckAt: string | null;
  openPositions: {
    symbol: string;
    entryDate: string;
    entry: number;
    lastPrice: number;
    stop: number;
    target: number;
    qty: number;
    daysHeld: number;
    score: number;
  }[];
  closedTrades: {
    symbol: string;
    entryDate: string;
    exitDate: string;
    entry: number;
    exit: number;
    qty: number;
    reason: string;
    pnl: number;
    netPct: number;
  }[];
  activityLog: string[];
};

export function PaperForwardCard() {
  const feed = usePrices();
  const [st, setSt] = useState<PaperForwardState | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const res = await fetch("/api/upstox/paper-forward", { cache: "no-store" });
      if (res.ok) setSt(await res.json());
    } catch {
      /* ignore transient fetch errors */
    }
  }

  useEffect(() => {
    let pending = false;
    async function checkPositions() {
      if (document.hidden || pending) return;
      pending = true;
      try { await refresh(); } finally { pending = false; }
    }
    void checkPositions();
    const id = setInterval(checkPositions, 5000);
    document.addEventListener("visibilitychange", checkPositions);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", checkPositions);
    };
  }, []);

  async function toggle() {
    if (!st) return;
    setBusy(true);
    try {
      const res = await fetch("/api/upstox/paper-forward/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !st.enabled }),
      });
      if (res.ok) setSt(await res.json());
    } finally {
      setBusy(false);
    }
  }

  if (!st) return <div className="panel pad" role="status">Waiting for the paper portfolio…</div>;
  // Revalue open shares only. Cash already includes paid fees and closed trades.
  const positions = st.openPositions.map((p) => {
    const tick = latest(feed, p.symbol, null);
    return { ...p, tick, mark: tick?.status === "Recent" ? tick.price : p.lastPrice };
  });
  const equity = positions.reduce((sum, p) => sum + p.qty * p.mark, st.cash);
  const pnl = equity - st.startingCapital;
  const retPct = st.startingCapital > 0 ? 100 * pnl / st.startingCapital : 0;
  const snapshots = positions.filter((p) => p.tick?.status !== "Recent").length;

  return (
    <section className={"panel paper-book " + css.summary}>
      <div className={css.cap}>
        <strong>Paper portfolio <span className="paper-state">{st.enabled ? "Active" : "Paused"}</span></strong>
        <span>Simulated trades only</span>
        <button type="button" className="secondary compact" disabled={busy} onClick={toggle}>
          {st.enabled ? "Pause" : "Resume"}
        </button>
      </div>
      <div className={css.metrics}>
        <div>
          <small>Portfolio value</small>
          <b>{money(equity)}</b>
        </div>
        <div>
          <small>Net P&amp;L</small>
          <b className={pnl >= 0 ? "pos" : "neg"}>{money(pnl)} <em>{signed(retPct, 2)}%</em></b>
        </div>
        <div><small>Available cash</small><b>{money(st.cash)}</b></div>
        <div><small>Positions held</small><b>{positions.length} / {st.maxSlots}</b></div>
      </div>
      <div className="positions-cap">
        <h3>Open positions</h3>
        <span>{snapshots ? "Saved prices for " + snapshots + " of " + positions.length + " positions" : feed.state} · IST</span>
      </div>
      {st.openPositions.length > 0 && (
        <div className="scroll-table" style={{ marginTop: 8 }}>
          <table>
            <thead>
              <tr>
                {["Symbol", "Qty", "Entry", "Last", "Last trade", "Stop", "Target", "Days", "P&L"].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {positions.map((p) => {
                const upnl = (p.mark - p.entry) * p.qty;
                return (
                  <tr key={p.symbol}>
                    <td><a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(p.symbol)} onClick={e=>e.stopPropagation()}><StockIcon symbol={p.symbol}/>{p.symbol}</a></td>
                    <td data-label="Shares">{p.qty}</td>
                    <td data-label="Entry">{money(p.entry)}</td>
                    <td data-label="Last"><TickPrice value={p.mark}/></td>
                    <td data-label="Last trade" style={{color: p.tick?.status === "Recent" ? "#71dfb3" : "#e5b975"}}>
                      {quoteTime(p.tick)}
                    </td>
                    <td data-label="Stop" className="neg">{money(p.stop)}</td>
                    <td data-label="Target" className="pos">{money(p.target)}</td>
                    <td data-label="Held">{p.daysHeld}d</td>
                    <td aria-label="Unrealised profit or loss" className={upnl >= 0 ? "pos" : "neg"}>{upnl<0?"−":"+"}{money(Math.abs(upnl))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="paper-foot">
        <span>Fees paid <b>{money(st.totalFees)}</b></span>
        <span>Max drawdown <b>{st.maxDrawdownPct.toFixed(2)}%</b></span>
        <span>Closed trades <b>{st.closedTrades.length}</b></span>
      </div>
      <details className="paper-info">
        <summary>Strategy &amp; schedule</summary>
        <p>{st.strategy} · NIFTY {st.niftyStatus ?? "Waiting for check"}. Keep Meridian running during market hours for automatic paper trading. Prices refresh every second while the market is open. The engine checks positions separately.</p>
      </details>
      {st.activityLog.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary>Activity log ({st.activityLog.length})</summary>
          {st.activityLog.slice(-10).reverse().map((line, i) => (
            <p key={i} className={css.note}>
              {line}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}

export function CalibrationPanel({ budget }: { budget: BudgetLike }) {
  const [strategy, setStrategy] = useState<"momentum" | "mean_reversion">("momentum");
  const [maxStocks, setMaxStocks] = useState(4000);
  const [splitView, setSplitView] = useState<"all" | "oos">("oos");
  const [niftyFilter, setNiftyFilter] = useState(false);
  const [outperformNifty, setOutperformNifty] = useState(false);
  const [minNetRR, setMinNetRR] = useState(0);
  const [minRvol, setMinRvol] = useState(0);
  const [data, setData] = useState<CalibrationReport | null>(null);
  const [exp, setExp] = useState<ExperimentReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [expBusy, setExpBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setData(null);
    setExp(null);
    setErr("");
  }, [
    strategy,
    budget.bracket,
    budget.minDays,
    budget.maxDays,
    budget.capital,
    budget.risk,
    budget.allocation,
    budget.slippageBps,
    niftyFilter,
    outperformNifty,
    minNetRR,
    minRvol,
  ]);

  async function run() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/upstox/calibration", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...budget,
          strategy,
          maxStocks,
          niftyFilter,
          outperformNifty,
          minNetRR,
          minRvol,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw Error(json.detail || "Calibration failed.");
      setData(json);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runExp() {
    setExpBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/upstox/experiments", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...budget, strategy, maxStocks }),
      });
      const json = await res.json();
      if (!res.ok) throw Error(json.detail || "Experiment failed.");
      setExp(json);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setExpBusy(false);
    }
  }

  const rows = data ? (splitView === "oos" ? data.calibrationOOS : data.calibrationAll) : [];

  return (
    <div className={css.wrap}>

      <section className={"panel " + css.form}>
        <strong>
          <BarChart3 size={16} /> Cross-stock backtest &amp; score calibration
        </strong>
        <div className="segments">
          <button
            type="button"
            className={strategy === "momentum" ? "selected" : ""}
            onClick={() => setStrategy("momentum")}
          >
            Momentum
          </button>
          <button
            type="button"
            className={strategy === "mean_reversion" ? "selected" : ""}
            onClick={() => setStrategy("mean_reversion")}
          >
            Mean-reversion
          </button>
        </div>
        <label>
          Stocks to test
          <input
            type="number"
            min={20}
            max={4000}
            step={100}
            value={maxStocks}
            onChange={(e) => setMaxStocks(Math.max(20, Math.min(4000, Number(e.target.value) || 4000)))}
          />
        </label>
        <button className="primary" disabled={busy} onClick={run}>
          {busy ? "Running across stocks…" : data ? "Re-run calibration" : "Run calibration"}
        </button>
        <button className="secondary" disabled={expBusy} onClick={runExp}>
          {expBusy ? "Comparing filters…" : "Compare all filters"}
        </button>
        <div className={css.filters} style={{ width: "100%", padding: "4px 0 0" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={niftyFilter}
              onChange={(e) => setNiftyFilter(e.target.checked)}
              style={{ width: "auto", margin: 0 }}
            />
            NIFTY 50 &gt; EMA50
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={outperformNifty}
              onChange={(e) => setOutperformNifty(e.target.checked)}
              style={{ width: "auto", margin: 0 }}
            />
            RS &gt; NIFTY (20d)
          </label>
          <select
            aria-label="Min Net R:R"
            value={minNetRR}
            onChange={(e) => setMinNetRR(Number(e.target.value))}
          >
            <option value={0}>Adaptive · min 1.25:1</option>
            <option value={1.5}>Min 1.5:1 Net R:R</option>
            <option value={2.0}>Min 2.0:1 Net R:R</option>
          </select>
          <select
            aria-label="Min RVOL"
            value={minRvol}
            onChange={(e) => setMinRvol(Number(e.target.value))}
          >
            <option value={0}>Any RVOL</option>
            <option value={1.2}>Min 1.2× RVOL</option>
            <option value={1.5}>Min 1.5× RVOL</option>
          </select>
        </div>
        {err && <span className="neg">{err}</span>}
      </section>

      {exp && (
        <section className={"panel " + css.table}>
          <div className={css.tools}>
            <strong>
              Filter ablation comparison ({count(exp.stocksTested)} stocks · {exp.cacheDate})
            </strong>
          </div>
          {exp.sectors.length > 0 && (
            <div className={css.tags} style={{ padding: "0 20px 10px" }}>
              {exp.sectors.map((s) => (
                <span
                  key={s.index}
                  className={
                    css.tag + " " + (s.aboveEma50 ? css.tagGood : css.tagWarn)
                  }
                >
                  {s.index} {s.ret20Pct != null ? signed(s.ret20Pct, 1) + "%" : ""}
                  {s.rsVsNifty20 != null ? ` (RS ${signed(s.rsVsNifty20, 1)})` : ""}
                </span>
              ))}
            </div>
          )}
          <div className="scroll-table">
            <table>
              <thead>
                <tr>
                  {[
                    "Variant",
                    "OOS trades",
                    "OOS win %",
                    "OOS avg %",
                    "OOS PF",
                    "Portfolio %",
                    "Max DD %",
                    "OOS ₹",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {exp.experiments.map((r) => (
                  <tr key={r.name}>
                    <td>
                      <b>{r.name}</b>
                    </td>
                    <td>{count(r.tradesOOS)}</td>
                    <td>{r.winRateOOS != null ? r.winRateOOS + "%" : "—"}</td>
                    <td className={r.avgNetOOS >= 0 ? "pos" : "neg"}>
                      {signed(r.avgNetOOS, 2)}%
                    </td>
                    <td>{r.pfOOS != null ? r.pfOOS.toFixed(2) : "—"}</td>
                    <td className={r.portfolioNetPct >= 0 ? "pos" : "neg"}>
                      {signed(r.portfolioNetPct, 2)}%
                    </td>
                    <td className="neg">{r.portfolioDDPct.toFixed(2)}%</td>
                    <td className={r.portfolioOOSRs >= 0 ? "pos" : "neg"}>
                      {money(r.portfolioOOSRs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={css.warning} style={{ padding: "10px 20px 14px" }}>
            {exp.warning}
          </p>
        </section>
      )}

      {data && (
        <>
          <section className={"panel " + css.summary}>
            <div className={css.cap}>
              <strong>
                {data.strategy === "momentum" ? "Momentum" : "Mean-reversion"} · {data.label} ·{" "}
                {count(data.stocksTested)} stocks tested (cache {data.cacheDate})
              </strong>
              <span>{data.stocksSkipped} excluded (&gt;22% jump / short history)</span>
            </div>
            <div className={css.metrics}>
              <div>
                <small>All trades (IS+OOS)</small>
                <b>
                  {count(data.overall.trades)}{" "}
                  {data.overall.winRate != null ? `(${data.overall.winRate}%)` : ""}
                </b>
              </div>
              <div>
                <small>OOS net % / trade</small>
                <b className={data.outOfSample.avgNetPct >= 0 ? "pos" : "neg"}>
                  {signed(data.outOfSample.avgNetPct, 2)}%
                </b>
              </div>
              <div>
                <small>Profit factor (OOS)</small>
                <b>{data.outOfSample.profitFactor?.toFixed(2) ?? "—"}</b>
              </div>
              <div>
                <small>Time in market</small>
                <b>{data.timeInMarketPct.toFixed(1)}%</b>
              </div>
            </div>
            <div className={css.tags}>
              <span className={css.tag}>
                IS (first 60%): {count(data.inSample.trades)} tr ·{" "}
                {signed(data.inSample.avgNetPct, 2)}%/tr · PF{" "}
                {data.inSample.profitFactor?.toFixed(2) ?? "—"}
              </span>
              <span className={css.tag}>
                OOS (last 40%): {count(data.outOfSample.trades)} tr ·{" "}
                {signed(data.outOfSample.avgNetPct, 2)}%/tr · PF{" "}
                {data.outOfSample.profitFactor?.toFixed(2) ?? "—"}
              </span>
              <span className={css.tag}>
                Per-trade Sharpe proxy: {data.overall.sharpeProxy ?? "—"}
              </span>
              <span className={css.tag}>Gap stops: {data.overall.gapStops}</span>
              <span className={css.tag}>Total fees: {money(data.overall.totalFees)}</span>
            </div>
            <p className={css.warning} style={{ marginTop: 8 }}>
              <ShieldAlert size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
              {data.scoreEdgeVerdict}
            </p>
          </section>

          <section className={"panel " + css.table}>
            <div className={css.tools}>
              <strong>Historical score calibration table (actual net results after CNC fees)</strong>
              <div className="segments">
                <button
                  type="button"
                  className={splitView === "oos" ? "selected" : ""}
                  onClick={() => setSplitView("oos")}
                >
                  Out-of-sample (40%)
                </button>
                <button
                  type="button"
                  className={splitView === "all" ? "selected" : ""}
                  onClick={() => setSplitView("all")}
                >
                  All trades (100%)
                </button>
              </div>
            </div>
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    {[
                      "Score bucket",
                      "Trades",
                      "Win rate",
                      "Avg net %",
                      "Median net %",
                      "Profit factor",
                      "Expectancy ₹",
                      "Avg hold",
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.bucket}>
                      <td>
                        <b>{b.bucket}</b>
                      </td>
                      <td>{count(b.trades)}</td>
                      <td>{b.winRate != null ? b.winRate + "%" : "— (<10)"}</td>
                      <td className={b.avgNetPct >= 0 ? "pos" : "neg"}>
                        {b.trades ? signed(b.avgNetPct, 2) + "%" : "—"}
                      </td>
                      <td className={b.medianNetPct >= 0 ? "pos" : "neg"}>
                        {b.trades ? signed(b.medianNetPct, 2) + "%" : "—"}
                      </td>
                      <td>{b.profitFactor != null ? b.profitFactor.toFixed(2) : "—"}</td>
                      <td className={b.expectancyRs >= 0 ? "pos" : "neg"}>
                        {b.trades ? money(b.expectancyRs) : "—"}
                      </td>
                      <td>{b.trades ? b.avgDays + "d" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {data.portfolio && (
            <section className={"panel " + css.summary}>
              <strong>
                Realistic shared-cash portfolio simulation (max {data.portfolio.maxSlots}{" "}
                concurrent positions)
              </strong>
              <div className={css.contextGrid} style={{ marginTop: 10 }}>
                <div>
                  <small>Ending equity</small>
                  <b className={data.portfolio.netReturnPct >= 0 ? "pos" : "neg"}>
                    {money(data.portfolio.endingEquity)} ({signed(data.portfolio.netReturnPct, 2)}%)
                  </b>
                </div>
                <div>
                  <small>Max drawdown</small>
                  <b className="neg">{data.portfolio.maxDrawdownPct.toFixed(2)}%</b>
                </div>
                <div>
                  <small>Trades taken / skipped</small>
                  <b>
                    {count(data.portfolio.tradesTaken)} / {count(data.portfolio.signalsSkippedNoCash)}{" "}
                    no cash
                  </b>
                </div>
                <div>
                  <small>Win rate / PF</small>
                  <b>
                    {data.portfolio.winRate != null ? data.portfolio.winRate + "%" : "—"} /{" "}
                    {data.portfolio.profitFactor != null
                      ? data.portfolio.profitFactor.toFixed(2)
                      : "—"}
                  </b>
                </div>
                <div>
                  <small>OOS net P&amp;L ({data.portfolio.oosTradesTaken} tr)</small>
                  <b className={data.portfolio.oosNetRs >= 0 ? "pos" : "neg"}>
                    {money(data.portfolio.oosNetRs)}
                  </b>
                </div>
                <div>
                  <small>Total CNC fees</small>
                  <b>{money(data.portfolio.totalFees)}</b>
                </div>
              </div>
            </section>
          )}

          {data.monteCarlo && (
            <section className={"panel " + css.summary}>
              <strong>
                Monte Carlo bootstrap ({count(data.monteCarlo.trials)} paths ×{" "}
                {data.monteCarlo.tradesPerPath} trades at {data.monteCarlo.allocationPct}% sizing)
              </strong>
              <div className={css.contextGrid} style={{ marginTop: 10 }}>
                <div>
                  <small>Median return</small>
                  <b className={data.monteCarlo.medianReturnPct >= 0 ? "pos" : "neg"}>
                    {signed(data.monteCarlo.medianReturnPct, 2)}%
                  </b>
                </div>
                <div>
                  <small>5th–95th pct return</small>
                  <b>
                    {signed(data.monteCarlo.p05ReturnPct, 1)}% to{" "}
                    {signed(data.monteCarlo.p95ReturnPct, 1)}%
                  </b>
                </div>
                <div>
                  <small>Median max drawdown</small>
                  <b>{data.monteCarlo.medianMaxDrawdownPct.toFixed(2)}%</b>
                </div>
                <div>
                  <small>95th pct worst DD</small>
                  <b className="neg">{data.monteCarlo.p95MaxDrawdownPct.toFixed(2)}%</b>
                </div>
                <div>
                  <small>99th pct worst DD</small>
                  <b className="neg">{data.monteCarlo.p99MaxDrawdownPct.toFixed(2)}%</b>
                </div>
                <div>
                  <small>Worst losing streak (med / p95)</small>
                  <b>
                    {data.monteCarlo.medianWorstStreak} / {data.monteCarlo.p95WorstStreak} losses
                  </b>
                </div>
              </div>
            </section>
          )}

          <details className={"panel " + css.rules}>
            <summary>Methodology &amp; honest data disclosures</summary>
            {data.disclosures.map((d) => (
              <p key={d}>{d}</p>
            ))}
          </details>
        </>
      )}
    </div>
  );
}
