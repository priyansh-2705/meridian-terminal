"use client";
import StockIcon from "./StockIcon";
import { latest, usePrices } from "../lib/livePrices";
import { useEffect, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ScanLine,
  SlidersHorizontal,
  ExternalLink,
} from "lucide-react";
import { money, num, signed } from "../lib/types";
import css from "./MarketPlans.module.css";

type Side = "buy" | "sell";
type Budget = {
  capital: number;
  risk: number;
  allocation: number;
  cost: number;
};
type SizingSettings = Budget & { stocks: number; direction: Side | "both" };
type Allocation = { budget: Budget; held: string[]; cash?: number };
type EstCharges = {
  statutory: number;
  withBrokerage: number;
  breakevenBps: number;
};
type TierTargets = {
  minutesLeft: number;
  timeFactor: number;
  expectedRemPct: number | null;
  stretchRatio: number | null;
  feasibility: string;
  conservative: { price: number; movePct: number };
  realistic: { price: number; movePct: number };
  aggressive: { price: number; movePct: number };
};
type EmpiricalTier = {
  key: string;
  label: string;
  targetPrice: number;
  requiredMovePct: number;
  rawHitRatePct: number;
  targetFirstPct: number;
  stopFirstPct: number;
  timeExitPct: number;
  netRR: number;
  expectedValueRs: number;
  feesEstimateRs: number;
};
type EmpiricalReport = {
  symbol: string;
  anchorTimeIST: string;
  exitTimeIST: string;
  sessionsTested: number;
  dateFrom: string;
  dateTo: string;
  mfeQuantilesPct: { p50: number; p75: number; p90: number };
  maeQuantilesPct: { p50: number; p75: number };
  tiers: EmpiricalTier[];
  verdict: string;
  disclosure: string;
};
type Plan = {
  side: Side;
  entry: number;
  quantity: number;
  stop: number;
  target: number;
  gain: number;
  loss: number;
  value: number;
  cost: number;
  estCharges?: EstCharges;
  targets?: TierTargets;
};
type Breadth = {
  total: number;
  advances: number;
  declines: number;
  unchanged: number;
  advanceRatio: number | null;
  aboveVwapPct: number | null;
  medianPct: number | null;
  regime: string;
};
type JournalItem = {
  session: string;
  symbol: string;
  side: Side;
  loggedAt: number;
  scanPrice: number;
  entry: number;
  stop: number;
  target: number;
  status: string;
  lastPrice: number;
  qualityScore?: number;
  regime?: string;
};
type Journal = {
  totalLogged: number;
  todayLogged: number;
  open: number;
  pending: number;
  hitTarget: number;
  hitStop: number;
  untriggered: number;
  resolved: number;
  winRate: number | null;
  note: string;
  recent: JournalItem[];
};
type DailyContext = {
  sessions: number;
  avgVol20: number;
  rvol: number | null;
  atr14: number;
  atrPct: number | null;
  atrUsed: number | null;
  high20: number;
  low20: number;
  distHigh20Pct: number | null;
  distLow20Pct: number | null;
  ema20: number;
  dailyTrend: string | null;
  asof: string;
};
type Row = {
  symbol: string;
  series: string;
  trade: number | null;
  price: number;
  pct: number | null;
  score: number | null;
  qualityScore?: number;
  conviction?: string;
  regimeAligned?: boolean | null;
  warnings?: string[];
  gapPct?: number | null;
  rangePctOfOpen?: number | null;
  imbalance?: number | null;
  reason: string | null;
  plan?: Plan;
  rank?: number;
  high: number;
  low: number;
  average: number;
  turnover: number;
  move: number;
  premium: number;
  rangePct: number;
  spread: number | null;
  tick: number;
  lot: number;
};
type Report = {
  total: number;
  processed: number;
  busy: boolean;
  completed: number | null;
  error: string | null;
  mode: "preview" | "opening" | "intraday" | "closedEntries";
  session: string;
  until: number;
  now: number;
  expired: boolean;
  scored: number;
  breadth?: Breadth;
  journal?: Journal;
  rows: Row[];
  counts: Record<string, number>;
};
const defaults: SizingSettings = {
  stocks: 0,
  direction: "buy",
  capital: 210000,
  risk: 0.5,
  allocation: 10,
  cost: 15,
};
// Tab memory only. Verifying a price in another workspace keeps the applied limits.
let applied = defaults;
export const intradaySettings = () => applied;
const fields = [
  ["capital", "Paper capital (₹)", 1, 1000000000, 1],
  ["risk", "Risk per idea (%)", 0.01, 5, 0.01],
  ["allocation", "Position cap (%)", 0.01, 100, 0.01],
  ["cost", "Round trip (bps)", 0, 500, 1],
] as const;
const count = (n: number) => num(n, 0);
const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const when = (n: number | null) => (n ? fmt.format(n * 1000) : "—");
const date = (s: string) =>
  new Date(s + "T12:00:00+05:30").toLocaleDateString("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const href = (symbol: string) =>
  "#market-check?symbol=" + encodeURIComponent(symbol);

function Sizing({
  settings,
  onApply,
}: {
  settings: SizingSettings;
  onApply: (b: SizingSettings) => void;
}) {
  const [stocks, setStocks] = useState(settings.stocks || "");
  const split = Number(stocks) > 0;
  const [advanced, setAdvanced] = useState(false);
  return (
    <form
      className={"panel " + css.form}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        onApply({
          capital: Number(data.get("capital")),
          risk: Number(data.get("risk")),
          cost: Number(data.get("cost")),
          allocation: Number(data.get("allocation") ?? settings.allocation),
          stocks: Number(stocks),
          direction: data.get("direction") as SizingSettings["direction"],
        });
      }}
    >
      <strong>Intraday budget</strong>
      <label>
        Number of stocks
        <input type="number" min={1} step={1} placeholder="All ideas"
          name="stocks" value={stocks} onChange={(e) => setStocks(e.target.value)} />
      </label>
      <label hidden={!split}>
        Shortlist
        <select name="direction" defaultValue={settings.direction} className={css.direction}>
          <option value="buy">Buys only</option>
          <option value="sell">Shorts only</option>
          <option value="both">Buys + shorts</option>
        </select>
      </label>
      {fields.map(([k, label, min, max, step]) => (
        split && k === "allocation" ? null :
        <label key={k} hidden={k !== "capital" && !advanced}>
          {label}
          <input
            name={k}
            onInvalid={() => setAdvanced(true)}
            aria-label={label}
            type="number"
            required
            min={min}
            max={max}
            step={step}
            defaultValue={settings[k]}
          />
        </label>
      ))}
      <button type="button" className="secondary" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}>
        <SlidersHorizontal size={14}/> Risk &amp; costs
      </button>
      <button className="primary">Apply limits</button>
      <div className={css.sizingNote}>
        {split ? "Equal cash limits replace the position cap. Available cash excludes swing holdings. Clear the count to return to all ideas."
          : "Enter a stock count to split available paper cash across a ranked shortlist."}
      </div>
    </form>
  );
}

function Idea({ row, side }: { row?: Row; side: Side }) {
  const feed = usePrices();
  const [ctx, setCtx] = useState<DailyContext | null>(null);
  const [ctxBusy, setCtxBusy] = useState(false);
  const [ctxErr, setCtxErr] = useState("");
  const [emp, setEmp] = useState<EmpiricalReport | null>(null);
  const [empBusy, setEmpBusy] = useState(false);
  const [empErr, setEmpErr] = useState("");
  const tick = row ? latest(feed, row.symbol, row.trade) : null;
  const buy = side === "buy",
    p = row?.plan;
  useEffect(() => {
    setCtx(null);
    setCtxErr("");
    setEmp(null);
    setEmpErr("");
  }, [row?.symbol]);
  async function loadEmpirical() {
    if (!row || !p || empBusy) return;
    setEmpBusy(true);
    setEmpErr("");
    try {
      const res = await fetch("/api/upstox/intraday-targets", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: row.symbol,
          side,
          entry: p.entry,
          stop: p.stop,
          aggressiveTarget: p.target,
          quantity: p.quantity,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.detail || "5-min target analysis unavailable.");
      setEmp(data);
    } catch (e) {
      setEmpErr((e as Error).message);
    } finally {
      setEmpBusy(false);
    }
  }
  async function loadContext() {
    if (!row || ctxBusy) return;
    setCtxBusy(true);
    setCtxErr("");
    try {
      const res = await fetch(
        "/api/upstox/plan-context/" + encodeURIComponent(row.symbol),
        { cache: "no-store" },
      );
      const data = await res.json();
      if (!res.ok) throw Error(data.detail || "Daily context unavailable.");
      setCtx(data);
    } catch (e) {
      setCtxErr((e as Error).message);
    } finally {
      setCtxBusy(false);
    }
  }
  return (
    <article className={"panel intraday-idea " + css.idea + " " + (buy ? css.buy : css.sell)}>
      <div className={css.cap}>
        <strong>
          {buy ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}
          {buy ? "Buy · paper long" : "Sell · paper short"}
        </strong>
        {row && (
          <span>
            Rank #{row.rank} · Q{(row.qualityScore ?? Math.abs(row.score!)).toFixed(1)} · Raw{" "}
            {Math.abs(row.score!).toFixed(1)}
          </span>
        )}
      </div>
      {row && p ? (
        <>
          <div className={css.name}>
            <h2><a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(row.symbol)+"&mode=intraday"} onClick={e=>e.stopPropagation()}><StockIcon symbol={row.symbol} size={38}/>{row.symbol}</a></h2>
            <b>
              {tick && <span className="pos">● </span>}
              {money(tick?.price ?? row.price)}
            </b>
            <span className={(tick?.pct ?? row.pct!) >= 0 ? "pos" : "neg"}>
              {signed(tick?.pct ?? row.pct!)}%
            </span>
            {tick && <small>{when(tick.trade)} IST</small>}
          </div>
          <div className={css.tags}>
            {row.conviction && (
              <span
                className={
                  css.tag +
                  " " +
                  (row.conviction === "High"
                    ? css.tagGood
                    : row.conviction === "Low"
                      ? css.tagWarn
                      : "")
                }
              >
                {row.conviction} conviction
              </span>
            )}
            {row.regimeAligned === true && (
              <span className={css.tag + " " + css.tagGood}>Regime aligned</span>
            )}
            {row.imbalance != null && (
              <span className={css.tag}>
                Book {signed(row.imbalance * 100, 0)}%
              </span>
            )}
            {row.gapPct != null && (
              <span className={css.tag}>Gap {signed(row.gapPct, 1)}%</span>
            )}
            {(row.warnings || []).map((w) => (
              <span key={w} className={css.tag + " " + css.tagWarn}>
                {w}
              </span>
            ))}
          </div>
          {tick && (buy ? tick.price >= p.entry : tick.price <= p.entry) && (
            <p className={css.warning}>
              At or past the trigger. Verify the price before logging any paper
              entry.
            </p>
          )}
          <div className={css.levels}>
            {[
              [buy ? "Buy trigger" : "Short trigger", money(p.entry)],
              ["Shares", count(p.quantity)],
              ["Target", money(p.target)],
              ["Stop-loss", money(p.stop)],
            ].map(([key, value], i) => (
              <div key={key}>
                <small>{key}</small>
                <b className={i === 2 ? "pos" : i === 3 ? "neg" : ""}>
                  {value}
                </b>
              </div>
            ))}
          </div>
          <div className="idea-risk">
            <span>Position <b>{money(p.value)}</b></span>
            <span>Risk <b className="neg">{money(p.loss)}</b></span>
            <span>Potential gain <b className="pos">{money(p.gain)}</b></span>
          </div>
          <details className="idea-more">
            <summary>Costs &amp; target scenarios</summary>
          <div className={css.note}>
            {p.estCharges && (
              <>
                {" "}
                Estimated MIS fees {money(p.estCharges.statutory)} (statutory) /{" "}
                {money(p.estCharges.withBrokerage)} w/ ₹20/leg brok (
                {p.estCharges.breakevenBps} bps)
              </>
            )}
          </div>
          {p.targets && (
            <div className={css.note} style={{ marginTop: 6 }}>
              <b>Target tiers ({p.targets.minutesLeft}m left · {p.targets.feasibility}):</b>{" "}
              Conservative {money(p.targets.conservative.price)} (+{p.targets.conservative.movePct}%) ·{" "}
              <b>Realistic {money(p.targets.realistic.price)} (+{p.targets.realistic.movePct}%)</b> ·{" "}
              Aggressive 2R {money(p.targets.aggressive.price)} (+{p.targets.aggressive.movePct}%)
            </div>
          )}
          <div style={{ marginTop: 8 }}>
            <button
              type="button"
              className="secondary compact"
              disabled={empBusy}
              onClick={loadEmpirical}
            >
              {empBusy
                ? "Analyzing 5-min history…"
                : emp
                  ? "Refresh 5-min hit rates & EV"
                  : "Check empirical 5-min hit rates & EV"}
            </button>
            {empErr && <p className="neg">{empErr}</p>}
            {emp && (
              <div style={{ marginTop: 8 }}>
                <p className={css.note}>
                  <b>{emp.verdict}</b> · {emp.sessionsTested} sessions ({emp.dateFrom} →{" "}
                  {emp.dateTo}, {emp.anchorTimeIST}→{emp.exitTimeIST} IST) · Favorable move
                  quantiles: p50 {emp.mfeQuantilesPct.p50}% / p75 {emp.mfeQuantilesPct.p75}% / p90{" "}
                  {emp.mfeQuantilesPct.p90}%
                </p>
                <div className="scroll-table" style={{ marginTop: 6 }}>
                  <table>
                    <thead>
                      <tr>
                        {["Tier", "Target", "Req %", "Hit %", "Tgt 1st", "Stop 1st", "Net R:R", "EV ₹"].map(
                          (h) => (
                            <th key={h}>{h}</th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {emp.tiers.map((t) => (
                        <tr key={t.key}>
                          <td>{t.label}</td>
                          <td>{money(t.targetPrice)}</td>
                          <td>{t.requiredMovePct.toFixed(2)}%</td>
                          <td>{t.rawHitRatePct.toFixed(1)}%</td>
                          <td className="pos">{t.targetFirstPct.toFixed(1)}%</td>
                          <td className="neg">{t.stopFirstPct.toFixed(1)}%</td>
                          <td>{t.netRR.toFixed(2)}:1</td>
                          <td className={t.expectedValueRs >= 0 ? "pos" : "neg"}>
                            {money(t.expectedValueRs)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={css.note} style={{ marginTop: 4 }}>
                  {emp.disclosure}
                </p>
              </div>
            )}
          </div>
          </details>
          <div className={css.bottom}>
            <details>
              <summary>Why this stock?</summary>
              <p>
                {signed(row.move)}% from open, {signed(row.premium)}% versus
                average price. The last price is {num(row.rangePct, 1)}% of the
                way from low to high. Turnover {money(row.turnover / 10000000)}{" "}
                crore.
              </p>
              <p>
                Only consider a paper{" "}
                {buy
                  ? "long above the high of " + money(row.high)
                  : "short below the low of " + money(row.low)}
                . Skip a gap through the trigger. {buy ? "Sell" : "Buy back"} at
                the first exit level reached or by 15:15 IST.
              </p>
              <p>
                Scan price {money(row.price)} · Trade {when(row.trade)} IST ·
                Tick {money(row.tick)} · Lot {row.lot} · Budgeted cost{" "}
                {money(p.cost)}
                {row.spread != null ? " · Spread " + row.spread + "%" : ""}
              </p>
              <button
                type="button"
                className="secondary compact"
                disabled={ctxBusy}
                onClick={loadContext}
              >
                {ctxBusy
                  ? "Loading 20d history…"
                  : ctx
                    ? "Refresh 20d context"
                    : "Check 20d RVOL, ATR & levels"}
              </button>
              {ctxErr && <p className="neg">{ctxErr}</p>}
              {ctx && (
                <div className={css.contextGrid}>
                  <div>
                    <small>20d RVOL</small>
                    <b>{ctx.rvol != null ? ctx.rvol.toFixed(2) + "×" : "—"}</b>
                  </div>
                  <div>
                    <small>14d ATR</small>
                    <b>
                      {money(ctx.atr14)}
                      {ctx.atrUsed != null ? " (" + ctx.atrUsed + "× used)" : ""}
                    </b>
                  </div>
                  <div>
                    <small>Daily trend</small>
                    <b>{ctx.dailyTrend ?? "—"}</b>
                  </div>
                  <div>
                    <small>20d High</small>
                    <b>
                      {money(ctx.high20)}
                      {ctx.distHigh20Pct != null
                        ? " (" + signed(ctx.distHigh20Pct, 1) + "%)"
                        : ""}
                    </b>
                  </div>
                  <div>
                    <small>20d Low</small>
                    <b>
                      {money(ctx.low20)}
                      {ctx.distLow20Pct != null
                        ? " (" + signed(ctx.distLow20Pct, 1) + "%)"
                        : ""}
                    </b>
                  </div>
                  <div>
                    <small>EMA 20 ({ctx.asof})</small>
                    <b>{money(ctx.ema20)}</b>
                  </div>
                </div>
              )}
            </details>
            <a href={href(row.symbol)}>
              Verify price <ExternalLink size={12} />
            </a>
          </div>
        </>
      ) : (
        <p className={css.note}>
          No qualifying {buy ? "buy" : "sell"} setup for this scan.
        </p>
      )}
    </article>
  );
}

async function allocate(settings: SizingSettings, signal: AbortSignal): Promise<Allocation> {
  const { capital, risk, cost, allocation, stocks } = settings;
  if (!stocks) return { budget: { capital, risk, cost, allocation }, held: [] };
  const res = await fetch("/api/upstox/paper-forward", { cache: "no-store", signal });
  if (!res.ok) throw Error("Cannot check swing cash. Shortlist unavailable.");
  const paper = await res.json();
  if (!Number.isFinite(paper.cash) || !Array.isArray(paper.openPositions))
    throw Error("Paper balance unavailable. Shortlist paused.");
  const available = Math.min(capital, Math.floor(paper.cash));
  if (available < 1) throw Error("No unallocated paper cash for intraday trades.");
  return {
    cash: paper.cash,
    held: paper.openPositions.map((p: {symbol: string}) => p.symbol),
    budget: { capital: available, risk, cost, allocation: 100 / stocks },
  };
}

function Shortlist({ rows, settings, sizing }: {
  rows: Row[]; settings: SizingSettings; sizing: Allocation;
}) {
  const feed = usePrices();
  const { stocks, direction } = settings;
  const { budget, held } = sizing;
  const cap = Math.floor(budget.capital * 100 / stocks);
  const seen = new Set(held);
  const picks = [];
  let used = 0, risk = 0;
  // The API ranks both directions together and sizes in whole lots.
  for (const row of rows) {
    const p = row.plan;
    if (!p || row.reason || seen.has(row.symbol) || (direction !== "both" && direction !== p.side)) continue;
    const reserve = Math.round((p.value + p.cost) * 100);
    if (p.quantity < 1 || reserve > cap) continue;
    seen.add(row.symbol);
    used += reserve;
    risk += p.loss;
    picks.push({row, p, reserve});
    if (picks.length === stocks) break;
  }
  return (
    <section aria-label="Intraday shortlist" className={"panel " + css.summary}>
      <div className={css.cap}>
        <strong>Intraday shortlist · {picks.length} of {stocks}</strong>
        <span>{direction === "both" ? "Buys and shorts combined" : direction === "buy" ? "Buys only" : "Shorts only"} · Paper only</span>
      </div>
      <div className={css.metrics}>
        <div><small>Intraday budget</small><b>{money(budget.capital)}</b></div>
        <div><small>Limit per stock</small><b>{money(cap / 100)}</b></div>
        <div><small>Planned with costs</small><b>{money(used / 100)}</b></div>
        <div><small>Unallocated</small><b>{money(budget.capital - used / 100)}</b></div>
      </div>
      {picks.length > 0 && <div className="scroll-table">
        <table>
          <thead><tr>{["Stock","Side","Last","Entry","Shares","With costs","Stop","Target","Est. loss","Est. gain","Conviction"].map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{picks.map(({row, p, reserve}) => {
            const tick = latest(feed, row.symbol, row.trade);
            return <tr key={row.symbol}>
              <td><a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(row.symbol)+"&mode=intraday"} onClick={e=>e.stopPropagation()}><StockIcon symbol={row.symbol}/>{row.symbol}</a></td>
              <td>{p.side === "buy" ? "Buy" : "Short"}</td>
              <td>{tick?.status === "Recent" ? "● " + money(tick.price) : money(row.price)}</td>
              <td>{money(p.entry)}</td><td>{p.quantity}</td><td>{money(reserve / 100)}</td>
              <td className="neg">{money(p.stop)}</td><td className="pos">{money(p.target)}</td>
              <td>{money(p.loss)}</td><td>{money(p.gain)}</td><td>{row.conviction ?? "—"}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      {picks.length < stocks && <p className={css.warning}>Only {picks.length} eligible. Unfilled slots stay in cash.</p>}
      <p className={css.note}>Paper cash {money(sizing.cash ?? 0)} · Combined estimated loss at stops {money(risk)}.
        {" "}Ranked by scan quality, excluding swing holdings. Share counts respect risk, volume, costs and lot sizes.
        {" "}This list changes with each scan. No cash is reserved or orders placed.</p>
    </section>
  );
}

function Results({
  report: r,
  settings,
  sizing,
  scanner,
}: {
  report: Report;
  settings: SizingSettings;
  sizing: Allocation;
  scanner: boolean;
}) {
  const budget = sizing.budget;
  const feed = usePrices();
  const [tab, setTab] = useState<"buy" | "sell" | "all" | "skips">(
    scanner ? "all" : "buy",
  );
  const [convictionFilter, setConvictionFilter] = useState<
    "all" | "high" | "high_mod" | "clean"
  >("all");
  const [regimeOnly, setRegimeOnly] = useState(false);
  const [sortBy, setSortBy] = useState<
    | "quality"
    | "conviction"
    | "raw"
    | "risk_asc"
    | "turnover"
    | "newest"
    | "price_asc"
    | "price_desc"
  >("quality");
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(0);
  const [time, setTime] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const now = Math.max(r.now, time / 1000);
  const preview = r.mode === "preview";
  const expired =
    r.expired || now >= r.until || !!(r.completed && now - r.completed > 90);
  const fresh = (row: Row) => preview || !!(row.trade && now - row.trade <= 60);
  const buys = r.rows.filter((x) => x.plan?.side === "buy" && fresh(x)),
    sells = r.rows.filter((x) => x.plan?.side === "sell" && fresh(x));
  const available = r.rows.map((x) =>
    !x.plan || fresh(x) ? x : { ...x, plan: undefined, reason: "Stale trade" },
  );
  const skips = available.filter((x) => !!x.reason);
  const lists = { buy: buys, sell: sells, all: available, skips };
  const convRank = (c?: string) =>
    c === "High" ? 3 : c === "Moderate" ? 2 : c === "Low" ? 1 : 0;
  const qUpper = query.trim().toUpperCase();
  const filtered = lists[tab]
    .filter((row) => {
      if (qUpper && !row.symbol.includes(qUpper)) return false;
      if (convictionFilter === "high" && row.conviction !== "High") return false;
      if (
        convictionFilter === "high_mod" &&
        row.conviction !== "High" &&
        row.conviction !== "Moderate"
      )
        return false;
      if (
        convictionFilter === "clean" &&
        (!row.plan || (row.warnings && row.warnings.length > 0))
      )
        return false;
      if (regimeOnly && row.regimeAligned !== true) return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      // Always keep valid plans ahead of skipped rows when sorting plan metrics
      const aSkip = a.plan ? 0 : 1;
      const bSkip = b.plan ? 0 : 1;
      if (sortBy === "price_asc") return a.price - b.price;
      if (sortBy === "price_desc") return b.price - a.price;
      if (sortBy === "newest") return (b.trade || 0) - (a.trade || 0);
      if (sortBy === "turnover") return (b.turnover || 0) - (a.turnover || 0);
      if (aSkip !== bSkip) return aSkip - bSkip;
      if (sortBy === "conviction") {
        const diff = convRank(b.conviction) - convRank(a.conviction);
        if (diff !== 0) return diff;
      }
      if (sortBy === "raw") {
        const diff = Math.abs(b.score || 0) - Math.abs(a.score || 0);
        if (diff !== 0) return diff;
      }
      if (sortBy === "risk_asc" && a.plan && b.plan) {
        return a.plan.loss - b.plan.loss;
      }
      const qDiff =
        (b.qualityScore ?? Math.abs(b.score || 0)) -
        (a.qualityScore ?? Math.abs(a.score || 0));
      if (qDiff !== 0) return qDiff;
      return Math.abs(b.score || 0) - Math.abs(a.score || 0);
    });
  const selectedRow = selectedSymbol
    ? available.find((x) => x.symbol === selectedSymbol && x.plan) || null
    : null;
  const hasFilters =
    convictionFilter !== "all" || regimeOnly || sortBy !== "quality";
  const last = Math.max(0, Math.ceil(filtered.length / 15) - 1),
    index = Math.min(page, last);
  const status = {
    preview: "Closed market preview",
    opening: "Opening range forming",
    intraday: "Intraday paper triggers",
    closedEntries: "Entry window closed",
  }[r.mode];
  const labels = {
    buy: "Buy",
    sell: "Sell",
    all: "All stocks",
    skips: "Excluded",
  };
  const missing = Math.max(0, r.total - r.rows.length);
  const oldest =
    r.rows.length -
    buys.length -
    sells.length -
    r.rows.filter((x) => !x.plan).length;
  return (
    <>
      <section className={"panel intraday-status " + css.summary}>
        <div className={css.cap}>
          <strong>
            <ScanLine size={17} />
            {expired ? "Expired scan" : status} · {date(r.session)}
          </strong>
          <span>
            {r.completed
              ? "Scan " + when(r.completed) + " IST"
              : "Connecting to Upstox"}
            {r.busy
              ? " · Updating " + count(r.processed) + " / " + count(r.total)
              : ""}
          </span>
        </div>
        <details className="scan-facts">
        <summary>{count(r.rows.length)} scanned · {expired ? "Awaiting update" : count(buys.length)+" buys · "+count(sells.length)+" shorts"} · {r.breadth?.regime || "Market details"}</summary>
        <div className={css.metrics}>
          {[
            ["Quotes checked", count(r.rows.length) + " / " + count(r.total)],
            ["Scored", count(r.scored)],
            ["Buy setups", expired ? "—" : count(buys.length)],
            ["Sell setups", expired ? "—" : count(sells.length)],
          ].map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <b>{v}</b>
            </div>
          ))}
        </div>
        {r.breadth && r.breadth.total > 0 && !expired && (
          <div className={css.tags}>
            <span
              className={
                css.tag +
                " " +
                (r.breadth.regime === "Risk-on"
                  ? css.tagGood
                  : r.breadth.regime === "Risk-off"
                    ? css.tagWarn
                    : "")
              }
            >
              Breadth: {r.breadth.regime}
            </span>
            <span className={css.tag}>
              Adv {count(r.breadth.advances)} / Dec {count(r.breadth.declines)}
            </span>
            {r.breadth.aboveVwapPct != null && (
              <span className={css.tag}>
                Above VWAP: {r.breadth.aboveVwapPct}%
              </span>
            )}
            {r.breadth.medianPct != null && (
              <span className={css.tag}>
                Median: {signed(r.breadth.medianPct, 2)}%
              </span>
            )}
          </div>
        )}
        </details>
        {r.busy && <progress max={r.total || 1} value={r.processed} />}
        {r.error && <p className="error">{r.error}</p>}
        {r.completed && missing > 0 && (
          <p className={css.warning}>
            {count(missing)} missing or rejected quotes. Rankings cover returned
            instruments only.
          </p>
        )}
        {oldest > 0 && (
          <p className={css.warning}>
            {oldest} setups aged out since the last update.
          </p>
        )}
        {expired ? (
          <p className={css.warning}>
            Waiting for a new scan. Previous levels are hidden.
          </p>
        ) : (
          r.completed && (
            <p className={css.note}>
              {preview
                ? "Previous session only. These levels expire at the next open. Wait for fresh trades and a new ranking from 09:20 IST."
                : r.mode === "opening"
                  ? "Waiting until 09:20 IST for the first five minutes of trading."
                  : r.mode === "closedEntries"
                    ? "No new entries after 15:00 IST. Close paper positions by 15:15 IST."
                    : "Use only recent trades. Skip gaps through the trigger. No new entries after 15:00 IST. Exit at target, stop or 15:15 IST, whichever comes first."}
            </p>
          )
        )}
      </section>
      {!expired && !!r.completed && (
        <>
          {settings.stocks > 0 && (preview || r.mode === "intraday") && (
            <Shortlist rows={available} settings={settings} sizing={sizing} />
          )}
          {!scanner && !settings.stocks && (
            <div className={css.pair}>
              <Idea
                side="buy"
                row={buys[0] ? { ...buys[0], rank: 1 } : undefined}
              />
              <Idea
                side="sell"
                row={sells[0] ? { ...sells[0], rank: 1 } : undefined}
              />
            </div>
          )}
          <p className={css.note}>
            {settings.stocks > 0 ? "Full scanner below · alternatives only." : "Independent paper ideas."}{" "}
            Each idea risks up to {money((budget.capital * budget.risk) / 100)} with a{" "}
            {num(budget.allocation, 2)}% position cap and {budget.cost} bps for costs.
            Sell means a simulated intraday short with a buyback. No borrowing
            or broker eligibility is assumed. Gaps and slippage can exceed
            modelled losses.
          </p>
          {selectedRow && selectedRow.plan && (
            <div className={css.spotlight}>
              <div className={css.spotlightHead}>
                <span>Inspecting selected row: {selectedRow.symbol}</span>
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() => setSelectedSymbol(null)}
                >
                  Close card
                </button>
              </div>
              <Idea side={selectedRow.plan.side} row={selectedRow} />
            </div>
          )}
          <section className={"panel " + css.table}>
            <div className={css.tools}>
              <div className="segments">
                {(["buy", "sell", "all", "skips"] as const).map((key) => (
                  <button
                    key={key}
                    className={tab === key ? "selected" : ""}
                    aria-pressed={tab === key}
                    onClick={() => {
                      setTab(key);
                      setPage(0);
                    }}
                  >
                    {labels[key]} · {lists[key].length}
                  </button>
                ))}
              </div>
              <input
                aria-label="Find a stock"
                placeholder="Search all stocks"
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
                value={convictionFilter}
                onChange={(e) => {
                  setConvictionFilter(
                    e.target.value as "all" | "high" | "high_mod" | "clean",
                  );
                  setPage(0);
                }}
              >
                <option value="all">All conviction</option>
                <option value="high">High conviction only</option>
                <option value="high_mod">High + Moderate</option>
                <option value="clean">No warnings (!)</option>
              </select>
              <select
                aria-label="Filter by regime alignment"
                value={regimeOnly ? "aligned" : "all"}
                onChange={(e) => {
                  setRegimeOnly(e.target.value === "aligned");
                  setPage(0);
                }}
              >
                <option value="all">All alignments</option>
                <option value="aligned">Regime aligned only</option>
              </select>
              <select
                aria-label="Sort stocks"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as typeof sortBy);
                  setPage(0);
                }}
              >
                <option value="quality">Sort: Quality (Q)</option>
                <option value="conviction">Sort: Conviction (High → Low)</option>
                <option value="raw">Sort: Raw score</option>
                <option value="risk_asc">Sort: Lowest Risk ₹</option>
                <option value="turnover">Sort: Highest Turnover</option>
                <option value="newest">Sort: Newest trade</option>
                <option value="price_asc">Sort: Price (Low → High)</option>
                <option value="price_desc">Sort: Price (High → Low)</option>
              </select>
              {hasFilters && (
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() => {
                    setConvictionFilter("all");
                    setRegimeOnly(false);
                    setSortBy("quality");
                    setPage(0);
                  }}
                >
                  Reset filters
                </button>
              )}
              <span className={css.note}>
                Click any Buy/Short row to open its full card
              </span>
            </div>
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    {[
                      "Symbol",
                      "Side",
                      "Q / Score",
                      "Price",
                      "Entry trigger",
                      "Shares",
                      "Target",
                      "Stop-loss",
                      "Risk ₹",
                      "Trade IST",
                    ].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(index * 15, index * 15 + 15).map((x) => {
                    const tick = latest(feed, x.symbol, x.trade);
                    const isSelected = selectedSymbol === x.symbol;
                    return (
                      <tr
                        key={x.symbol}
                        className={
                          (x.plan ? css.clickableRow : "") +
                          (isSelected ? " " + css.selectedRow : "")
                        }
                        onClick={() => {
                          if (x.plan) setSelectedSymbol(x.symbol);
                        }}
                      >
                        <td>
                          <a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(x.symbol)+"&mode=intraday"} onClick={e=>e.stopPropagation()}><StockIcon symbol={x.symbol}/>{x.symbol}</a>
                        </td>
                        <td
                          className={
                            x.plan?.side === "buy" ? "pos" : x.plan ? "neg" : ""
                          }
                        >
                          {x.plan?.side === "buy"
                            ? "Buy"
                            : x.plan
                              ? "Short"
                              : "Skip"}
                        </td>
                        <td
                          title={
                            x.plan
                              ? [
                                  x.conviction ? x.conviction + " conviction" : "",
                                  x.qualityScore != null ? "Quality " + x.qualityScore : "",
                                  ...(x.warnings || []),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : undefined
                          }
                        >
                          {x.plan && x.qualityScore != null ? (
                            <>
                              Q{x.qualityScore.toFixed(1)}
                              {x.warnings && x.warnings.length > 0 && (
                                <span
                                  className="neg"
                                  title={x.warnings.join(" · ")}
                                >
                                  {" "}
                                  !
                                </span>
                              )}
                              <small className={css.scoreSub}>
                                {x.conviction ?? "—"} · Raw{" "}
                                {Math.abs(x.score || 0).toFixed(1)}
                              </small>
                            </>
                          ) : x.score == null ? (
                            "—"
                          ) : (
                            signed(x.score, 1)
                          )}
                        </td>
                        <td>
                          {tick && <span className="pos">● </span>}
                          {money(tick?.price ?? x.price)}
                        </td>
                        {x.plan ? (
                          <>
                            <td>{money(x.plan.entry)}</td>
                            <td>{x.plan.quantity}</td>
                            <td className="pos">{money(x.plan.target)}</td>
                            <td className="neg">{money(x.plan.stop)}</td>
                            <td>{money(x.plan.loss)}</td>
                          </>
                        ) : (
                          <td colSpan={5} className={css.note}>
                            {x.reason}
                          </td>
                        )}
                        <td>{when(tick?.trade ?? x.trade)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!filtered.length && (
              <p className="empty">No matching stocks for this selection.</p>
            )}
            <div className={css.tools}>
              <span>
                {count(filtered.length)} results · Page {index + 1} of{" "}
                {last + 1}
              </span>
              <div>
                <button
                  className="secondary compact"
                  disabled={!index}
                  onClick={() => setPage(index - 1)}
                >
                  Previous
                </button>{" "}
                <button
                  className="secondary compact"
                  disabled={index === last}
                  onClick={() => setPage(index + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </section>
          <details className={"panel " + css.rules}>
            <summary>How scores, prices and exclusions work</summary>
            <p>
              Last prices refresh every second from the shared Upstox stream
              during market hours. Scores, triggers and quantities use the full
              scan, which refreshes about once a minute while open. Every
              returned instrument is checked. Price moves from the previous
              close, open and average traded price contribute up to 25, 20 and
              20 points. Range position adds up to 25 and turnover adds up to 10
              in the direction of the move. The quality score (Q) adjusts the
              raw score for NSE market-breadth regime alignment, order-book
              imbalance, large opening gaps, extended ranges, and real Indian
              MIS brokerage drag. Scores are rule outputs, not probabilities.
            </p>
            <p>
              Regular EQ only, at least ₹20 per share and ₹5 crore traded. The
              four directional signals must agree, with a score magnitude of at
              least 55 and price in the outer 30% of the range. Intraday trades
              must be at most 60 seconds old with a spread up to 0.2%. Preview
              uses the latest completed session without a spread check.
            </p>
            <p>
              Trigger one tick beyond the range. Stop distance is the largest of
              one third of the range, 0.5% of entry and two ticks. Target is at
              least 2× modelled risk after the cost allowance. Shares round down
              to a whole lot under the risk, capital and 0.1% volume limits.
              Never combine all these independent plans as a portfolio.
            </p>
            {Object.entries(r.counts).map(([k, v]) => (
              <div key={k}>
                {k} · {count(v)}
              </div>
            ))}
          </details>
          {r.journal && (
            <details className={"panel " + css.rules}>
              <summary>
                Forward signal log · {count(r.journal.totalLogged)} tracked (
                {count(r.journal.todayLogged)} today)
              </summary>
              <p>
                Top 5 live intraday Buy &amp; Sell setups are logged once per
                session (closed-market preview rows are never logged). Open{" "}
                {r.journal.open} · Pending {r.journal.pending} · Hit target{" "}
                {r.journal.hitTarget} · Hit stop {r.journal.hitStop} ·
                Untriggered {r.journal.untriggered}
                {r.journal.winRate != null
                  ? " · Win rate " + r.journal.winRate + "%"
                  : " · Win rate withheld (<10 resolved)"}
              </p>
              <p>{r.journal.note}</p>
              {r.journal.recent.length > 0 && (
                <div className="scroll-table">
                  <table>
                    <thead>
                      <tr>
                        {[
                          "Date",
                          "Symbol",
                          "Side",
                          "Entry",
                          "Target",
                          "Stop",
                          "Last",
                          "Status",
                        ].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {r.journal.recent.map((j) => (
                        <tr key={`${j.session}-${j.symbol}-${j.side}`}>
                          <td>{j.session}</td>
                          <td><a className="symbol-btn" href={"#stock?symbol="+encodeURIComponent(j.symbol)+"&mode=intraday"} onClick={e=>e.stopPropagation()}><StockIcon symbol={j.symbol}/>{j.symbol}</a></td>
                          <td className={j.side === "buy" ? "pos" : "neg"}>
                            {j.side === "buy" ? "Buy" : "Short"}
                          </td>
                          <td>{money(j.entry)}</td>
                          <td className="pos">{money(j.target)}</td>
                          <td className="neg">{money(j.stop)}</td>
                          <td>{money(j.lastPrice)}</td>
                          <td>{j.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </details>
          )}
        </>
      )}
    </>
  );
}

export default function MarketPlans({ scanner }: { scanner: boolean }) {
  const [settings, setSettings] = useState(() => applied),
    [dirty, setDirty] = useState(false),
    [report, setReport] = useState<(Report & { sizing: Allocation }) | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function load() {
      let wait = 10000;
      try {
        if (document.visibilityState === "visible") {
          const sizing = await allocate(settings, controller.signal);
          const response = await fetch("/api/upstox/plans", {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(sizing.budget),
            signal: controller.signal,
          });
          const data = await response.json();
          if (!response.ok)
            throw Error(
              typeof data.detail === "string"
                ? data.detail
                : "Could not update the scan. Check your input limits.",
            );
          if (active) {
            setReport({ ...data, sizing });
            setError("");
            wait = data.busy ? 3000 : 10000;
          }
        }
      } catch (e) {
        if (active) {
          setError((e as Error).message);
          setReport(null);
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
  }, [settings]);
  return (
    <div className={css.wrap}>
      <div className="intraday-sizing" onChange={() => setDirty(true)}>
        <Sizing
          settings={settings}
          onApply={(b) => {
            setReport(null);
            applied = b;
            setDirty(false);
            setSettings(b);
          }}
        />
      </div>
      {dirty && (
        <p className={css.warning} role="status">
          Apply your new limits to recalculate share quantities.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error} <a href="#connections">Connections</a>
        </p>
      )}
      {!report && !error && (
        <div className="panel pad" role="status">
          Checking NSE quotes and sizing paper plans…
        </div>
      )}
      {report && !dirty && (
        <Results report={report} settings={settings} sizing={report.sizing} scanner={scanner} />
      )}
    </div>
  );
}
