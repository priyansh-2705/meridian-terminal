"use client";
import {TickPrice} from "./TickPrice";
import StockIcon from "./StockIcon";

import { useEffect, useState } from "react";
import {
  ChevronDown,
  CalendarDays,
  ExternalLink,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { money, num, signed } from "../lib/types";
import SwingTrend from "./SwingTrend";
import { PaperForwardCard, CalibrationPanel, RecoveryScanner } from "./QuantLab";
import { latest, quoteTime, usePrices } from "../lib/livePrices";
import css from "./MarketPlans.module.css";

type Bracket = "short" | "swing" | "medium" | "long" | "custom";
type Budget = {
  bracket: Bracket;
  minDays: number;
  maxDays: number;
  capital: number;
  risk: number;
  allocation: number;
  slippageBps: number;
};
type EstCharges = {
  statutory: number;
  withBrokerage: number;
  dp: number;
  breakevenBps: number;
};
type Plan = {
  side: "buy";
  entry: number;
  stop: number;
  target: number;
  quantity: number;
  value: number;
  loss: number;
  gain: number;
  grossGain: number;
  netRR?: number;
  breakevenWinRatePct?: number | null;
  targetMovePct?: number;
  targetBasis?: string;
  expectedMovePct?: number;
  targetFeasible?: boolean;
  breakoutTrigger?: number;
  pullbackLow?: number;
  pullbackHigh?: number;
  estCharges: EstCharges;
  stopAtrMult: number;
  minDays: number;
  maxDays: number;
};
type Metrics = {
  sessions: number;
  asof: string;
  lastClose: number;
  ema20: number;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  atr14: number;
  atrPct: number | null;
  atrUsed: number | null;
  avgVol20: number;
  rvol20: number | null;
  high20: number;
  low20: number;
  high60: number;
  low60: number;
  high250?: number;
  low250?: number;
  distHigh20Pct?: number | null;
  distHigh250Pct?: number | null;
  ret5: number | null;
  ret20: number | null;
  ret60: number | null;
  jumpDate: string | null;
};
type Row = {
  trade?: number | null;
  symbol: string;
  series: string;
  price: number;
  pct: number | null;
  turnover: number;
  verified: boolean;
  score: number | null;
  conviction: string | null;
  evidence: string[];
  warnings: string[];
  reason: string | null;
  metrics: Metrics | null;
  plan: Plan | null;
};
type Breadth = {
  total: number;
  advances: number;
  declines: number;
  aboveVwapPct: number | null;
  medianPct: number | null;
  regime: string;
};
type Report = {
  bracket: Bracket;
  label: string;
  minDays: number;
  maxDays: number;
  stopAtrMult: number;
  total: number;
  checked: number;
  eligible: number;
  verified: number;
  busy: boolean;
  completed: number | null;
  error: string | null;
  breadth: Breadth;
  enrichment: {
    running: boolean;
    enriched: number;
    eligible: number;
    error: string | null;
  };
  counts: Record<string, number>;
  rows: Row[];
};
type BacktestTrade = {
  signalDate: string;
  entryDate: string;
  exitDate: string;
  entry: number;
  exit: number;
  qty: number;
  days: number;
  reason: string;
  fees: number;
  pnl: number;
};
type Backtest = {
  symbol: string;
  label: string;
  minDays: number;
  maxDays: number;
  stopAtrMult: number;
  start: string;
  end: string;
  sessions: number;
  tradesCount: number;
  wins: number;
  winRate: number | null;
  profitFactor?: number | null;
  expectancyRs?: number;
  avgWinRs?: number;
  avgLossRs?: number;
  gapStops?: number;
  buyAndHoldPct?: number;
  oosTrades?: number;
  oosWinRate?: number | null;
  oosNetRs?: number;
  netPct: number;
  endingCapital: number;
  maxDrawdownPct: number;
  totalFees: number;
  avgDays: number;
  warnings: string[];
  trades: BacktestTrade[];
};

const BRACKETS: { key: Bracket; label: string; min: number; max: number }[] = [
  { key: "short", label: "2–5 days", min: 2, max: 5 },
  { key: "swing", label: "5–15 days", min: 5, max: 15 },
  { key: "medium", label: "20–45 days", min: 20, max: 45 },
  { key: "long", label: "45–120 days", min: 45, max: 120 },
  { key: "custom", label: "Custom", min: 5, max: 15 },
];

const defaults: Budget = {
  bracket: "swing",
  minDays: 5,
  maxDays: 15,
  capital: 210000,
  risk: 1.0,
  allocation: 15,
  slippageBps: 10,
};

let savedSwingBudget = defaults;
export const swingSettings = () => savedSwingBudget;
const count = (n: number) => num(n, 0);
const href = (symbol: string) =>
  "#market-check?symbol=" + encodeURIComponent(symbol);

function SwingPrice({ row, detail = false }: { row: Row; detail?: boolean }) {
  const tick = latest(usePrices(), row.symbol, row.trade ?? null);
  const recent = tick?.status === "Recent";
  const pct = recent ? tick.pct : row.pct;
  const price = <span title={recent ? quoteTime(tick) + " IST" : "Saved scan price"}>
    {recent && "● "}<TickPrice value={recent ? tick.price : row.price}/>
  </span>;
  if (!detail) return price;
  return <>
    <b>{price}</b>
    {pct != null && <span className={pct >= 0 ? "pos" : "neg"}>{signed(pct)}%</span>}
  </>;
}

function SwingCard({ row, budget }: { row: Row; budget: Budget }) {
  const [bt, setBt] = useState<Backtest | null>(null);
  const [btBusy, setBtBusy] = useState(false);
  const [btErr, setBtErr] = useState("");
  const p = row.plan;
  const m = row.metrics;

  useEffect(() => {
    setBt(null);
    setBtErr("");
  }, [row.symbol, budget.bracket, budget.minDays, budget.maxDays]);

  async function runBacktest() {
    setBtBusy(true);
    setBtErr("");
    try {
      const res = await fetch("/api/upstox/swing-backtest", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...budget, symbol: row.symbol }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.detail || "Backtest unavailable.");
      setBt(data);
    } catch (e) {
      setBtErr((e as Error).message);
    } finally {
      setBtBusy(false);
    }
  }

  return (
    <article className="swing-focus panel" id="swing-focus">
      <div className="swing-focus-grid">
        <section className="swing-stock">
          <div className="swing-heading">
            <div><small>{row.series || "EQ"} · NSE · {row.verified ? "History verified" : "Snapshot"}</small>
              <h2><a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(row.symbol)} onClick={e=>e.stopPropagation()}><StockIcon symbol={row.symbol} size={36}/>{row.symbol}</a></h2></div>
            <div className="swing-last"><SwingPrice row={row} detail /></div>
          </div>
          <SwingTrend key={row.symbol} symbol={row.symbol}/>
        </section>
        <section className="swing-order">
          <div className="swing-heading">
            <h3>Trade plan</h3>
            <small>{budget.minDays}–{budget.maxDays} days · Delivery</small>
          </div>
          {p ? <>
            <div className="swing-prices">
              <div><small>Entry</small><b>{money(p.entry)}</b></div>
              <div><small>Target</small><b className="pos">{money(p.target)}</b></div>
              <div><small>Stop-loss</small><b className="neg">{money(p.stop)}</b></div>
            </div>
            <dl>
              <div><dt>Position · {count(p.quantity)} shares</dt><dd>{money(p.value)}</dd></div>
              <div><dt>Potential gain</dt><dd className="pos">{money(p.gain)}</dd></div>
              <div><dt>Estimated loss</dt><dd className="neg">{money(p.loss)}</dd></div>
            </dl>
          </> : <p className={css.note}>{row.reason || "Waiting for daily history."}</p>}
          <div className="swing-signals">
            <span title="A relative setup score, not the chance of success">Score <b>{row.score?.toFixed(1) ?? "—"}</b> / 100</span>
            {row.conviction && <span>{row.conviction === "Pending" ? "Pending" : row.conviction + " conviction"}</span>}
          </div>
          {row.warnings.map(w => <p key={w} className={css.warning}>{w}</p>)}
        </section>
      </div>
      <div className="swing-extra">
        <details>
          <summary>Entry scenarios &amp; costs <ChevronDown size={14}/></summary>
          {p ? <>
          <div className={css.note}>
            Position {money(p.value)} · Est. loss {money(p.loss)} · Net gain{" "}
            {money(p.gain)}
            {p.netRR != null && p.netRR > 0 && (
              <>
                {" "}
                · Net R:R <b>{p.netRR.toFixed(2)}:1</b>
                {p.breakevenWinRatePct != null
                  ? ` (BE win ${p.breakevenWinRatePct}%)`
                  : ""}
              </>
            )}{" "}
            · CNC fees {money(p.estCharges.statutory)} (stat+DP) /{" "}
            {money(p.estCharges.withBrokerage)} w/ ₹20/leg brok (
            {p.estCharges.breakevenBps} bps)
          </div>
          {(p.breakoutTrigger != null || p.pullbackLow != null) && (
            <div className={css.note} style={{ marginTop: 4 }}>
              Two entry scenarios — <b>Breakout:</b> above{" "}
              {p.breakoutTrigger != null ? money(p.breakoutTrigger) : "—"} ·{" "}
              <b>Pullback zone:</b>{" "}
              {p.pullbackLow != null && p.pullbackHigh != null
                ? `${money(p.pullbackLow)}–${money(p.pullbackHigh)}`
                : "—"}
              {p.targetMovePct != null && p.expectedMovePct != null
                ? ` · Target +${p.targetMovePct}% · Limited by ${p.targetBasis || "historical range"}`
                : ""}
            </div>
          )}
          </> : <p>Plan unavailable</p>}
        </details>
        <details>
          <summary>Technical indicators <ChevronDown size={14}/></summary>
          <div className={css.tags}>
        {m?.rvol20 != null && (
          <span className={css.tag}>RVOL {m.rvol20.toFixed(2)}×</span>
        )}
        {m?.rsi14 != null && (
          <span className={css.tag}>RSI {m.rsi14.toFixed(1)}</span>
        )}
        {m?.ret20 != null && (
          <span className={css.tag}>20d {signed(m.ret20, 1)}%</span>
        )}
        {m?.ret60 != null && (
          <span className={css.tag}>60d {signed(m.ret60, 1)}%</span>
        )}
          </div>
        {!m && <p>Waiting for daily history.</p>}
      {m && (
        <div className={css.contextGrid}>
          <div>
            <small>EMA 20 / 50</small>
            <b>
              {money(m.ema20)} / {m.ema50 != null ? money(m.ema50) : "—"}
            </b>
          </div>
          <div>
            <small>14d ATR</small>
            <b>
              {money(m.atr14)} ({m.atrPct ?? "—"}%)
            </b>
          </div>
          <div>
            <small>20d High / Low</small>
            <b>
              {money(m.high20)} / {money(m.low20)}
            </b>
          </div>
          <div>
            <small>60d High / Low</small>
            <b>
              {money(m.high60)} / {money(m.low60)}
            </b>
          </div>
          <div>
            <small>52w High</small>
            <b>
              {m.high250 != null ? money(m.high250) : "—"}
              {m.distHigh250Pct != null
                ? ` (${signed(m.distHigh250Pct, 1)}%)`
                : ""}
            </b>
          </div>
          <div>
            <small>Data through</small>
            <b>
              {m.asof} ({m.sessions}d)
            </b>
          </div>
        </div>
      )}
        </details>
        <details>
          <summary>Evidence &amp; backtest <ChevronDown size={14}/></summary>
          {row.evidence.length > 0 && (
            <p>{row.evidence.join(" · ")}</p>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <button
              type="button"
              className="secondary compact"
              disabled={btBusy}
              onClick={runBacktest}
            >
              {btBusy
                ? "Running backtest…"
                : `Backtest ${budget.minDays}–${budget.maxDays}d bracket`}
            </button>
          </div>
          {btErr && <p className="neg">{btErr}</p>}
          {bt && (
            <div style={{ marginTop: 10 }}>
              <div className={css.contextGrid}>
                <div>
                  <small>Net return ({bt.sessions}d)</small>
                  <b className={bt.netPct >= 0 ? "pos" : "neg"}>
                    {signed(bt.netPct, 2)}%
                  </b>
                </div>
                <div>
                  <small>Max drawdown</small>
                  <b>{bt.maxDrawdownPct.toFixed(2)}%</b>
                </div>
                <div>
                  <small>Trades / Wins</small>
                  <b>
                    {bt.tradesCount} / {bt.wins}{" "}
                    {bt.winRate != null ? `(${bt.winRate}%)` : "(<10 sample)"}
                  </b>
                </div>
                <div>
                  <small>Avg hold</small>
                  <b>{bt.avgDays} sessions</b>
                </div>
                <div>
                  <small>Total CNC fees</small>
                  <b>{money(bt.totalFees)}</b>
                </div>
                <div>
                  <small>Profit factor</small>
                  <b>{bt.profitFactor != null ? bt.profitFactor.toFixed(2) : "—"}</b>
                </div>
                <div>
                  <small>Expectancy / trade</small>
                  <b className={(bt.expectancyRs ?? 0) >= 0 ? "pos" : "neg"}>
                    {bt.expectancyRs != null ? money(bt.expectancyRs) : "—"}
                  </b>
                </div>
                <div>
                  <small>Buy &amp; Hold ({bt.sessions}d)</small>
                  <b className={(bt.buyAndHoldPct ?? 0) >= 0 ? "pos" : "neg"}>
                    {bt.buyAndHoldPct != null ? signed(bt.buyAndHoldPct, 2) + "%" : "—"}
                  </b>
                </div>
                <div>
                  <small>OOS (last 40%)</small>
                  <b>
                    {bt.oosTrades ?? 0} tr ·{" "}
                    {bt.oosNetRs != null ? money(bt.oosNetRs) : "—"}
                    {bt.oosWinRate != null ? ` (${bt.oosWinRate}%)` : ""}
                  </b>
                </div>
                <div>
                  <small>Window</small>
                  <b>
                    {bt.start} → {bt.end}
                  </b>
                </div>
              </div>
              {bt.warnings.map((w) => (
                <p key={w} className={css.warning}>
                  {w}
                </p>
              ))}
              {bt.trades.length > 0 && (
                <div className="scroll-table" style={{ marginTop: 8 }}>
                  <table>
                    <thead>
                      <tr>
                        {[
                          "Entry",
                          "Exit",
                          "Days",
                          "Qty",
                          "Reason",
                          "Fees",
                          "Net P&L",
                        ].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {bt.trades.slice(-8).reverse().map((t) => (
                        <tr key={t.entryDate + t.exitDate}>
                          <td>
                            {t.entryDate} · {money(t.entry)}
                          </td>
                          <td>
                            {t.exitDate} · {money(t.exit)}
                          </td>
                          <td>{t.days}</td>
                          <td>{t.qty}</td>
                          <td>{t.reason}</td>
                          <td>{money(t.fees)}</td>
                          <td className={t.pnl >= 0 ? "pos" : "neg"}>
                            {money(t.pnl)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </details>
        <a href={href(row.symbol)}>
          Verify price <ExternalLink size={12} />
        </a>
      </div>
    </article>
  );
}

export default function SwingPlans() {
  const [budget, setBudget] = useState<Budget>(() => savedSwingBudget);
  const [view, setView] = useState<"momentum" | "recovery" | "calibration" | "paper">("momentum");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"verified" | "all" | "skips">("verified");
  const [convFilter, setConvFilter] = useState<"all" | "high" | "high_mod" | "clean">("all");
  const [sortBy, setSortBy] = useState<
    "score" | "rvol" | "ret20" | "ret60" | "risk_asc" | "turnover" | "price_asc" | "price_desc"
  >("score");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Row | null>(null);
  const [showBudget,setShowBudget]=useState(false);
  const [customTicker, setCustomTicker] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupErr, setLookupErr] = useState("");

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function load() {
      let wait = 10000;
      try {
        if (document.visibilityState === "visible") {
          const res = await fetch("/api/upstox/swing-plans", {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(budget),
            signal: controller.signal,
          });
          const data = await res.json();
          if (!res.ok) throw Error(data.detail || "Could not load swing scan.");
          if (active) {
            setReport(data);
            setError("");
            wait = data.busy || data.enrichment?.running ? 4000 : 15000;
          }
        }
      } catch (e) {
        if (active && (e as Error).name !== "AbortError") {
          setError((e as Error).message);
        }
      } finally {
        if (active) timer = setTimeout(load, wait);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [budget]);

  async function analyzeTicker(e: React.FormEvent) {
    e.preventDefault();
    const sym = customTicker.trim().toUpperCase();
    if (!sym) return;
    setLookupBusy(true);
    setLookupErr("");
    try {
      const res = await fetch("/api/upstox/swing-analyze", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...budget, symbol: sym }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.detail || `Could not analyze ${sym}.`);
      setSelected({
        ...data,
        trade: null,
        turnover: 0,
        reason: data.plan ? null : "Budget or liquidity below 1 share",
      });
    } catch (err) {
      setLookupErr((err as Error).message);
    } finally {
      setLookupBusy(false);
    }
  }

  function applyBudget(next: Budget) {
    savedSwingBudget = next;
    setSelected(null);
    setReport(null);
    setBudget(next);
    setPage(0);
  }

  const allRows = report?.rows || [];
  const verifiedRows = allRows.filter((x) => x.verified && !x.reason);
  const skipRows = allRows.filter((x) => !!x.reason);
  const lists = { verified: verifiedRows, all: allRows, skips: skipRows };
  const activeTab =
    tab === "verified" && verifiedRows.length === 0 ? "all" : tab;
  const qUpper = query.trim().toUpperCase();

  const filtered = lists[activeTab]
    .filter((row) => {
      if (qUpper && !row.symbol.includes(qUpper)) return false;
      if (convFilter === "high" && row.conviction !== "High") return false;
      if (
        convFilter === "high_mod" &&
        row.conviction !== "High" &&
        row.conviction !== "Moderate"
      )
        return false;
      if (
        convFilter === "clean" &&
        (!row.verified || row.warnings.length > 0)
      )
        return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      if (sortBy === "price_asc") return a.price - b.price;
      if (sortBy === "price_desc") return b.price - a.price;
      if (sortBy === "turnover") return b.turnover - a.turnover;
      if (sortBy === "rvol")
        return (b.metrics?.rvol20 ?? -1) - (a.metrics?.rvol20 ?? -1);
      if (sortBy === "ret20")
        return (b.metrics?.ret20 ?? -999) - (a.metrics?.ret20 ?? -999);
      if (sortBy === "ret60")
        return (b.metrics?.ret60 ?? -999) - (a.metrics?.ret60 ?? -999);
      if (sortBy === "risk_asc") {
        if (!a.plan && !b.plan) return 0;
        if (!a.plan) return 1;
        if (!b.plan) return -1;
        return a.plan.loss - b.plan.loss;
      }
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return (b.score ?? -1) - (a.score ?? -1);
    });

  const lastPage = Math.max(0, Math.ceil(filtered.length / 15) - 1);
  const idx = Math.min(page, lastPage);
  const topPick = verifiedRows[0] || allRows.find((x) => !x.reason) || null;

  return (
    <div className={css.wrap + " swing-desk"}>
      <nav className="swing-tabs" aria-label="Swing views">
        {([["momentum","Momentum"],["recovery","Recovery"],["paper","Paper trades"],["calibration","Backtests"]] as const).map(([key,label])=>
          <button key={key} aria-pressed={view===key} onClick={()=>setView(key)}>{label}</button>)}
      </nav>
      {view !== "paper" && <>
      <div className="swing-bar">
        <label className="swing-duration"><CalendarDays size={16}/>
          <select aria-label="Holding period" value={budget.bracket} onChange={e=>{
            const b=BRACKETS.find(x=>x.key===e.target.value)!;
            applyBudget({...budget,bracket:b.key,minDays:b.key==="custom"?budget.minDays:b.min,maxDays:b.key==="custom"?budget.maxDays:b.max});
          }}>
          {BRACKETS.map(b=><option key={b.key} value={b.key}>{b.label}</option>)}
          </select>
        </label>
        <button type="button" className="swing-budget" aria-expanded={showBudget} onClick={()=>setShowBudget(!showBudget)}>
          <SlidersHorizontal size={15}/> {money(budget.capital)} · {budget.risk}% risk
          <ChevronDown size={14} />
        </button>
        {view==="momentum" && <form className="swing-lookup" onSubmit={analyzeTicker}>
          <Search size={15}/>
          <input placeholder="NSE symbol" value={customTicker} onChange={e=>setCustomTicker(e.target.value.toUpperCase())} aria-label="Check any NSE stock"/>
          <button className="secondary compact" disabled={lookupBusy}>{lookupBusy?"Checking…":"Analyze"}</button>
        </form>}
      </div>
      {view==="momentum" && lookupErr && <p role="alert" className="neg">{lookupErr}</p>}
      {budget.bracket==="custom" && <section className={"panel " + css.form}>
        {budget.bracket === "custom" && (
          <>
            <label>
              Min days
              <input
                type="number"
                min={1}
                max={120}
                value={budget.minDays}
                onChange={(e) => {
                  const minD = Math.max(1, Number(e.target.value) || 1);
                  applyBudget({
                    ...budget,
                    minDays: minD,
                    maxDays: Math.max(minD, budget.maxDays),
                  });
                }}
              />
            </label>
            <label>
              Max days
              <input
                type="number"
                min={budget.minDays}
                max={180}
                value={budget.maxDays}
                onChange={(e) =>
                  applyBudget({
                    ...budget,
                    maxDays: Math.max(
                      budget.minDays,
                      Number(e.target.value) || budget.minDays,
                    ),
                  })
                }
              />
            </label>
          </>
        )}
      </section>}
      {showBudget && <form
        className={"panel " + css.form}
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          setShowBudget(false);
          applyBudget({
            ...budget,
            capital: Number(data.get("capital")),
            risk: Number(data.get("risk")),
            allocation: Number(data.get("allocation")),
            slippageBps: Number(data.get("slippageBps")),
          });
        }}
      >
        <strong>
          <SlidersHorizontal size={15} /> Delivery CNC sizing
        </strong>
        <label>
          Capital (₹)
          <input
            name="capital"
            type="number"
            min={1}
            max={1000000000}
            defaultValue={budget.capital}
            required
          />
        </label>
        <label>
          Risk per idea (%)
          <input
            name="risk"
            type="number"
            min={0.05}
            max={5}
            step={0.05}
            defaultValue={budget.risk}
            required
          />
        </label>
        <label>
          Position cap (%)
          <input
            name="allocation"
            type="number"
            min={1}
            max={100}
            step={1}
            defaultValue={budget.allocation}
            required
          />
        </label>
        <label>
          Slippage (bps)
          <input
            name="slippageBps"
            type="number"
            min={0}
            max={200}
            defaultValue={budget.slippageBps}
            required
          />
        </label>
        <button className="primary">Apply limits</button>
      </form>}
      </>}
      {view === "paper" ? <PaperForwardCard /> : view === "recovery" ? (
        <RecoveryScanner budget={budget} />
      ) : view === "calibration" ? (
        <CalibrationPanel budget={budget} />
      ) : (
        <>
      {error && (
        <p className="error" role="alert">
          {error} <a href="#connections">Connections</a>
        </p>
      )}

      {!report && !error && (
        <div className="panel pad" role="status">
          Screening all NSE cash stocks for your duration bracket…
        </div>
      )}

      {report && (
        <>
          <details className="swing-scan">
            <summary><span><i className="dot" /> {count(report.checked)} scanned · {count(report.verified)} verified</span>
              <span>{report.breadth?.regime} {report.busy || report.enrichment.running ? " · Updating" : ""} <ChevronDown size={14}/></span></summary>
            <section className={"panel " + css.summary}>
            <div className={css.cap}>
              <strong>
                <CalendarDays size={17} />
                {report.label} · Stop -{report.stopAtrMult}× ATR · Experimental target · ≥1.25 net R ·
                Long-only CNC
              </strong>
              <span>
                V3 history enriched: {count(report.enrichment.enriched)} /{" "}
                {count(report.enrichment.eligible)} liquid EQ
                {report.enrichment.running ? " (scanning in background…)" : ""}
              </span>
            </div>
            <div className={css.metrics}>
              <div>
                <small>Universe checked</small>
                <b>
                  {count(report.checked)} / {count(report.total)}
                </b>
              </div>
              <div>
                <small>Eligible liquid EQ</small>
                <b>{count(report.eligible)}</b>
              </div>
              <div>
                <small>V3 verified setups</small>
                <b>{count(report.verified)}</b>
              </div>
              <div>
                <small>Excluded</small>
                <b>{count(skipRows.length)}</b>
              </div>
            </div>
            {report.breadth && report.breadth.total > 0 && (
              <div className={css.tags}>
                <span
                  className={
                    css.tag +
                    " " +
                    (report.breadth.regime === "Risk-on"
                      ? css.tagGood
                      : report.breadth.regime === "Risk-off"
                        ? css.tagWarn
                        : "")
                  }
                >
                  Breadth: {report.breadth.regime}
                </span>
                <span className={css.tag}>
                  Adv {count(report.breadth.advances)} / Dec{" "}
                  {count(report.breadth.declines)}
                </span>
                {report.breadth.medianPct != null && (
                  <span className={css.tag}>
                    Median: {signed(report.breadth.medianPct, 2)}%
                  </span>
                )}
              </div>
            )}
            {(report.enrichment.running || report.busy) && (
              <progress
                max={report.enrichment.eligible || 1}
                value={report.enrichment.enriched}
              />
            )}

            <p className={css.note}>
              Verification checks daily history. It does not predict a profit. Delivery plans are long only.
            </p>
          </section>
          </details>
          {report.enrichment.error && <p className={css.warning}>{report.enrichment.error}</p>}
          {selected ? (
            <div className={css.spotlight}>
              <div className={css.spotlightHead}>
                <span>Inspecting {selected.symbol}</span>
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() => setSelected(null)}
                >
                  Close card
                </button>
              </div>
              <SwingCard row={selected} budget={budget} />
            </div>
          ) : (
            topPick?.plan ? <SwingCard row={topPick} budget={budget} /> :
            <p className={css.note}>{report.enrichment.running ? "Checking daily history…" :
              "No qualifying swing setup. Review exclusions below or stay in paper cash."}</p>
          )}

          <section className={"panel " + css.table}>
            <div className={css.tools}>
              <div className="segments">
                {(
                  [
                    ["verified", "Verified"],
                    ["all", "All stocks"],
                    ["skips", "Excluded"],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    className={activeTab === k ? "selected" : ""}
                    onClick={() => {
                      setTab(k);
                      setPage(0);
                    }}
                  >
                    {lbl} · {lists[k].length}
                  </button>
                ))}
              </div>
              <input
                aria-label="Search all stocks"
                placeholder="Search stocks"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setTab("all");
                  setPage(0);
                }}
              />
            </div>
            <div className={css.filters}>
              <select
                aria-label="Filter by conviction"
                value={convFilter}
                onChange={(e) => {
                  setConvFilter(e.target.value as typeof convFilter);
                  setPage(0);
                }}
              >
                <option value="all">All conviction</option>
                <option value="high">High conviction only</option>
                <option value="high_mod">High + Moderate</option>
                <option value="clean">V3 verified · No warnings</option>
              </select>
              <select
                aria-label="Sort swing setups"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as typeof sortBy);
                  setPage(0);
                }}
              >
                <option value="score">Sort: Swing score</option>
                <option value="rvol">Sort: Highest 20d RVOL</option>
                <option value="ret20">Sort: Best 20d return</option>
                <option value="ret60">Sort: Best 60d return</option>
                <option value="risk_asc">Sort: Lowest Risk ₹</option>
                <option value="turnover">Sort: Highest Turnover</option>
                <option value="price_asc">Sort: Price (Low → High)</option>
                <option value="price_desc">Sort: Price (High → Low)</option>
              </select>
              <span className={css.note}>
                Select a stock to view its plan
              </span>
            </div>
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    {[
                      "Symbol",
                      "Status",
                      "Score",
                      "Price",
                      "Target",
                      "Stop-loss",
                      "Shares",
                      "Risk ₹",
                      "RVOL / 20d",
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(idx * 15, idx * 15 + 15).map((x) => (
                    <tr
                      key={x.symbol}
                      className={
                        css.clickableRow +
                        (selected?.symbol === x.symbol
                          ? " " + css.selectedRow
                          : "")
                      }
                      onClick={() => {setSelected(x);requestAnimationFrame(()=>document.getElementById("swing-focus")?.scrollIntoView({block:"nearest"}))}}
                    >
                      <td>
                        <a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(x.symbol)} onClick={e=>e.stopPropagation()}><StockIcon symbol={x.symbol}/>{x.symbol}</a>
                      </td>
                      <td>
                        {x.reason ? (
                          <span className={css.note}>Skip</span>
                        ) : x.verified ? (
                          <span className="pos">Verified</span>
                        ) : (
                          <span className={css.note}>Queued</span>
                        )}
                      </td>
                      <td>
                        {x.score != null ? (
                          <>
                            {x.score.toFixed(1)}
                            {x.warnings.length > 0 && x.verified && (
                              <span
                                className="neg"
                                title={x.warnings.join(" · ")}
                              >
                                {" "}
                                !
                              </span>
                            )}
                            <small className={css.scoreSub}>
                              {x.conviction ?? "—"}
                            </small>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td><SwingPrice row={x} /></td>
                      {x.plan ? (
                        <>
                          <td className="pos">{money(x.plan.target)}</td>
                          <td className="neg">{money(x.plan.stop)}</td>
                          <td>{x.plan.quantity}</td>
                          <td>{money(x.plan.loss)}</td>
                        </>
                      ) : (
                        <td colSpan={4} className={css.note}>
                          {x.reason || "Awaiting V3 daily candles…"}
                        </td>
                      )}
                      <td>
                        {x.metrics ? (
                          <>
                            {x.metrics.rvol20 != null
                              ? x.metrics.rvol20.toFixed(2) + "×"
                              : "—"}
                            <small className={css.scoreSub}>
                              {x.metrics.ret20 != null
                                ? signed(x.metrics.ret20, 1) + "%"
                                : "—"}
                            </small>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!filtered.length && (
              <p className="empty">No matching stocks for this selection.</p>
            )}
            <div className={css.tools}>
              <span>
                {count(filtered.length)} results · Page {idx + 1} of{" "}
                {lastPage + 1}
              </span>
              <div>
                <button
                  className="secondary compact"
                  disabled={!idx}
                  onClick={() => setPage(idx - 1)}
                >
                  Previous
                </button>{" "}
                <button
                  className="secondary compact"
                  disabled={idx === lastPage}
                  onClick={() => setPage(idx + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </section>
        </>
      )}
        </>
      )}
    </div>
  );
}
