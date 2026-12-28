"use client";
import IntradaySpark from "./IntradaySpark";
import StockIcon from "./StockIcon";

import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  CircleAlert,
  ScanLine,
  Search,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { api, money, num, signed } from "../lib/types";

import "./daily.css";

type Check = {
  close: number;
  volume: number;
  atr: number;
  support: number;
  resistance: number;
  score: number;
  rsi: number;
  relative: number;
  pattern: string;
  closes: number[];
  facts: { text: string; points: number }[];
};
type Row = {
  symbol: string;
  series: string;
  score: number | null;
  price?: number;
  change?: number | null;
  month?: number | null;
  value?: number;
  reason: string;
  detail?: Check;
};
type Pick = Row & { score: number; detail: Check };
type Report = {
  asof: string;
  finished: string;
  total: number;
  checks: number;
  rows: Row[];
};
type Snapshot = {
  phase: string;
  total: number;
  checks: number;
  checked: number;
  prefixes: number;
  prefixCount: number;
  error: string;
  report: Report | null;
  unchanged: boolean;
  deadline: string | null;
};
const asDate = (d: string) =>
  new Date(d).toLocaleDateString("en-GB", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
  });
const style = (x: number) => (x < 0 ? "neg" : x > 0 ? "pos" : "muted");
const pct = (x?: number | null) => (x == null ? "—" : signed(x, 1) + "%");
const rate = 0.0017;
const roundDown = (n: number) => Math.floor(n * 100 + 1e-7) / 100;
const valid = (row: Row): row is Pick =>
  !!row.detail && !row.reason && row.score !== null;

function model(p: Pick, capital: number, risk: number) {
  const { close, atr, volume } = p.detail;
  const max = roundDown(close + atr * 0.25);
  const stop = roundDown(max - 2 * atr);
  const target = roundDown(max + 2 * (max - stop));
  const outlay = max * (1 + rate);
  const atRisk = outlay - stop * (1 - rate);
  const shares =
    stop > 0 && atRisk > 0
      ? Math.floor(
          Math.min(
            (capital * risk) / 100 / atRisk,
            (capital * 0.1) / outlay,
            volume * 0.01,
          ),
        )
      : 0;
  return {
    max,
    stop,
    target,
    shares,
    outlay: shares * outlay,
    loss: shares * atRisk,
    gain: shares * (target * (1 - rate) - outlay),
  };
}
function Value({
  title,
  text,
  tone = "",
}: {
  title: string;
  text: string;
  tone?: string;
}) {
  return (
    <div className="dp-value">
      <span>{title}</span>
      <b className={tone}>{text}</b>
    </div>
  );
}
function Plan({
  row,
  capital,
  risk,
  expired,
}: {
  row: Pick;
  capital: number;
  risk: number;
  expired: boolean;
}) {
  const [owned, setOwned] = useState("");
  const d = row.detail,
    buy = row.score > 0;
  const { max, stop, target, shares, outlay, loss, gain } = model(
    row,
    capital,
    risk,
  );
  const held = Number(owned);
  const qty =
    Number.isSafeInteger(held) && held > 0 && held <= 10000000 ? held : 0;
  return (
    <section className="panel dp-focus">
      <div className="panel-head">
        <h2>
          <StockIcon symbol={row.symbol}/>{row.symbol}
        </h2>
        <a
          className="secondary compact"
          href={"#market-check?symbol=" + encodeURIComponent(row.symbol)}
        >
          Check Upstox
        </a>
        <a
          className="secondary compact"
          href={"#swing-research?symbol=" + encodeURIComponent(row.symbol)}
        >
          Evidence &amp; tests
          <ArrowUpRight size={13} />
        </a>
      </div>
      <div className="dp-hero">
        <div>
          <span>Published close</span>
          <strong>{money(d.close)}</strong>
          <span className={style(row.change || 0)}>
            {pct(row.change)} snapshot
          </span>
        </div>
        <div className="dp-graph">
          <IntradaySpark symbol={row.symbol} fill />
          <small>1D · 1 min</small>
        </div>
        <div>
          <span>Trend score</span>
          <strong className={style(d.score)}>{signed(d.score, 0)}</strong>
          <span>{d.pattern}</span>
        </div>
      </div>
      {expired ? (
        <div className="dp-warning">
          Opening window expired. Wait for a new published scan.
        </div>
      ) : buy ? (
        <div className="dp-body">
          <h3>
            <ShieldCheck />
            Paper buy plan
          </h3>
          {!shares ? (
            <p className="dp-warning">
              No position. The current limits allow zero shares.
            </p>
          ) : (
            <>
              <div className="dp-levels">
                <Value title="Entry ceiling" text={money(max)} />
                <Value title="Shares" text={num(shares, 0)} />
                <Value title="Stop-loss" text={money(stop)} tone="neg" />
                <Value title="Full target" text={money(target)} tone="pos" />
              </div>
              <ol className="dp-steps">
                <li>
                  <b>Next opening print</b> Model {num(shares, 0)} shares only
                  if the open is between <strong>{money(d.close)}</strong> and{" "}
                  <strong>{money(max)}</strong>. Otherwise skip. No later entry.
                </li>
                <li>
                  <b>After entry</b> Exit all at the first stop or target touch.
                  If both occur in one daily candle, count the stop first. A gap
                  through the stop can cost more.
                </li>
                <li>
                  <b>Time exit</b> Exit at the next open after a negative
                  50-session rule score, or at the tenth trading session’s
                  close, whichever comes first.
                </li>
              </ol>
              <div className="dp-levels dp-three">
                <Value title="Cash required" text={money(outlay)} />
                <Value title="Loss at stop" text={money(loss)} tone="neg" />
                <Value title="Gain at target" text={money(gain)} tone="pos" />
              </div>
              <p>
                Estimates use the entry ceiling and 0.17% per side for fees and
                slippage. Gaps and missed fills can change outcomes.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="dp-body">
          <h3>
            <ShieldCheck />
            Exit review · existing long only
          </h3>
          <p>
            This stock meets the bearish screen. The long-only model exits an
            existing position at the next session’s open. It never opens a
            short.
          </p>
          <label className="dp-owned">
            Shares already held
            <input
              type="number"
              min="0"
              max="10000000"
              step="1"
              placeholder="0"
              value={owned}
              onChange={(e) => setOwned(e.target.value)}
            />
          </label>
          {qty ? (
            <>
              <div className="dp-levels dp-three">
                <Value title="Exit shares" text={num(qty, 0)} />
                <Value title="Price reference" text={money(d.close)} />
                <Value
                  title="Est. proceeds"
                  text={money(qty * d.close * (1 - rate))}
                />
              </div>
              <p>
                The opening price is unknown. Proceeds use the last published
                close less 0.17% estimated exit costs. No additional target or
                stop applies once closed.
              </p>
            </>
          ) : (
            <p className="dp-warning">
              {owned && Number(owned) !== 0
                ? "Enter a valid whole-share quantity."
                : "No shares entered. No sale is assumed."}
            </p>
          )}
        </div>
      )}
      <div className="dp-body dp-why">
        <h3>Why it ranked</h3>
        <p>
          30-day move {pct(row.month)} · RSI {num(d.rsi, 1)} · Volume{" "}
          {num(d.relative, 1)}× average · ATR {money(d.atr)}
        </p>
        {d.facts.map((f) => (
          <div key={f.text}>
            <b className={style(f.points)}>{signed(f.points, 0)}</b>
            {f.text}
          </div>
        ))}
        <a href={"#nse-market?symbol=" + encodeURIComponent(row.symbol)}>
          View chart and corporate actions <ArrowUpRight size={13} />
        </a>
      </div>
    </section>
  );
}

function Universe({ rows }: { rows: Row[] }) {
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState("All");
  const [take, setTake] = useState(25);
  const visible = rows.filter(
    (r) =>
      r.symbol.includes(term.toUpperCase().trim()) &&
      (filter === "All" ||
        (filter === "Excluded"
          ? !!r.reason
          : filter === "No score"
            ? r.score === null
            : valid(r))),
  );
  return (
    <details className="panel dp-all">
      <summary>All {num(rows.length, 0)} symbols and exclusions</summary>
      <div className="dp-line">
        <div className="searchbox">
          <Search size={14} />
          <input
            aria-label="Search all symbols"
            placeholder="Find a ticker"
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setTake(25);
            }}
          />
        </div>
        <select
          aria-label="Scan outcome"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setTake(25);
          }}
        >
          {["All", "Shortlisted", "Excluded", "No score"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span>{num(visible.length, 0)} matches</span>
      </div>
      <div className="scroll-table">
        <table>
          <thead>
            <tr>
              {[
                "Symbol",
                "Series",
                "Day",
                "30 days",
                "Screen",
                "Trend",
                "Outcome",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, take).map((r) => (
              <tr key={r.symbol}>
                <td>
                  <a
                    href={
                      "#swing-research?symbol=" + encodeURIComponent(r.symbol)
                    }
                  >
                    <StockIcon symbol={r.symbol}/>{r.symbol}
                  </a>
                </td>
                <td>{r.series}</td>
                <td>{pct(r.change)}</td>
                <td>{pct(r.month)}</td>
                <td>{r.score == null ? "—" : signed(r.score, 1)}</td>
                <td>{r.detail ? signed(r.detail.score, 0) : "—"}</td>
                <td>
                  {r.reason || (r.score! > 0 ? "Buy study" : "Exit review")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visible.length > take && (
        <button className="panel-link" onClick={() => setTake(take + 50)}>
          Show more
        </button>
      )}
    </details>
  );
}

function Board({ report, expired }: { report: Report; expired: boolean }) {
  const [capital, setCapital] = useState("100000"),
    [risk, setRisk] = useState("0.5");
  const [sell, setSell] = useState(false),
    [key, setKey] = useState("");
  const amount = Number(capital),
    percent = Number(risk);
  const allowed =
    amount >= 1000 && amount <= 1e8 && percent >= 0.1 && percent <= 1;
  const cap = allowed ? amount : 0;
  const picks = report.rows
    .filter(valid)
    .sort(
      (a, b) =>
        Math.abs(b.detail.score) - Math.abs(a.detail.score) ||
        Math.abs(b.score) - Math.abs(a.score) ||
        a.symbol.localeCompare(b.symbol),
    );
  const buys = picks.filter((r) => r.score > 0),
    exits = picks.filter((r) => r.score < 0);
  const list = sell ? exits : buys;
  const current = list.find((r) => r.symbol === key) || list[0];
  const scored = report.rows.filter((r) => r.score !== null).length;
  const basket = buys
    .map((p) => model(p, cap, percent))
    .filter((p) => p.shares > 0)
    .slice(0, 3);
  return (
    <>
      <div className="dp-counters">
        <Value title="Symbols checked" text={num(report.total, 0)} />
        <Value title="Screen scores" text={num(scored, 0)} />
        <Value title="History checks" text={num(report.checks, 0)} />
        <Value title="Buy studies" text={String(buys.length)} tone="pos" />
        <Value title="Exit reviews" text={String(exits.length)} tone="neg" />
      </div>
      <div className="dp-line dp-settings">
        <label>
          Paper capital (₹)
          <input
            type="number"
            min="1000"
            max="100000000"
            value={capital}
            onChange={(e) => setCapital(e.target.value)}
          />
        </label>
        <label>
          Risk per trade (%)
          <input
            type="number"
            min=".1"
            max="1"
            step=".1"
            value={risk}
            onChange={(e) => setRisk(e.target.value)}
          />
        </label>
        <p>
          {!allowed ? (
            "Use ₹1,000–₹10 crore and 0.1–1% risk."
          ) : expired ? (
            "Previous session only. No active plans."
          ) : (
            <>
              Top {basket.length} affordable studies combined ·{" "}
              <b>{money(basket.reduce((n, p) => n + p.outlay, 0))}</b> capital ·{" "}
              <b>{money(basket.reduce((n, p) => n + p.loss, 0))}</b> loss at
              stops before gaps
            </>
          )}
        </p>
      </div>
      <div className="dp-grid">
        <div className="dp-stack">
          <section className="panel">
            <div className="tabs">
              <button
                className={!sell ? "active" : ""}
                onClick={() => setSell(false)}
              >
                Buy studies · {buys.length}
              </button>
              <button
                className={sell ? "active" : ""}
                onClick={() => setSell(true)}
              >
                Sell if held · {exits.length}
              </button>
            </div>
            <div className="dp-row dp-labels">
              <span>Rank / stock</span>
              <span>Close</span>
              <span>Screen</span>
              <span>Trend</span>
            </div>
            {list.map((p, i) => (
              <button
                key={p.symbol}
                aria-pressed={current === p}
                className="dp-row"
                onClick={() => {
                  setKey(p.symbol);
                  if (window.innerWidth <= 1000)
                    document
                      .querySelector(".dp-focus")
                      ?.scrollIntoView({ behavior: "smooth" });
                }}
              >
                <span>
                  <small>{i + 1}</small>
                  <b><StockIcon symbol={p.symbol}/>{p.symbol}</b>
                </span>
                <span>{num(p.detail.close)}</span>
                <span>{signed(p.score, 1)}</span>
                <b className={style(p.detail.score)}>
                  {signed(p.detail.score, 0)}
                </b>
              </button>
            ))}
            {!list.length && (
              <p className="empty">No qualifying setups on this side.</p>
            )}
          </section>
          <div className="dp-warning">
            <CircleAlert size={15} />
            These are ranked paper scenarios. Scores are rule totals, not
            probabilities. The opening price and stop fill are unknown.
          </div>
          <details className="panel dp-method">
            <summary>Ranking and sizing rules</summary>
            <p>
              Every symbol is checked. A snapshot score combines the 30-day move
              (45 points at ±15%), daily move (30 at ±5%) and position within
              the daily range (±25). Missing or stale inputs get no score.
            </p>
            <p>
              Regular EQ only, price ≥ ₹20 and last price × volume ≥ ₹5 crore.
              Daily and monthly moves must agree and stay below 9.5% and 60% in
              absolute terms. The minimum absolute score is 35.
            </p>
            <p>
              The top 15 each way get 50-session checks. The trend score must
              confirm at ±50 or beyond. Buy studies also need at least average
              volume and RSI below 75. Rank by trend strength, then screen
              strength.
            </p>
            <p>
              Each buy is an alternative. The illustration combines up to three
              affordable names. Size is capped at 10% of capital, 1% of prior
              volume and the loss budget including costs. Entry ceiling is close
              + 0.25 ATR, stop is 2 ATR below the ceiling and target is twice
              that risk above it.
            </p>
            <p>
              Levels are model estimates rounded to paise. The Swing research
              backtest uses its own next-open rule and does not test this
              ranking or entry window. No orders, monitoring or automatic exits.
            </p>
          </details>
        </div>
        {current ? (
          <Plan
            key={current.symbol}
            row={current}
            capital={cap}
            risk={percent}
            expired={expired}
          />
        ) : (
          <div className="panel empty">
            No plan for this side. Check the exclusions below.
          </div>
        )}
      </div>
      <Universe rows={report.rows} />
    </>
  );
}

export default function DailyPlans() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let alive = true,
      known = "",
      timer: ReturnType<typeof setTimeout>;
    async function read() {
      let wait = 2500;
      try {
        const s = await api<Snapshot>(
          "nse/daily" + (known ? "?known=" + encodeURIComponent(known) : ""),
        );
        if (!alive) return;
        known = s.unchanged ? known : s.report?.finished || "";
        setSnapshot((old) =>
          s.unchanged ? { ...s, report: old?.report || null } : s,
        );
        setError("");
        if (s.phase === "ready") wait = 60000;
        if (s.phase === "waiting") wait = 30000;
      } catch (e) {
        if (alive)
          setError(
            e instanceof Error && e.message === "Not Found"
              ? "This backend needs the Daily plans update. Restart Meridian."
              : "Unable to verify NSE data. Retry the connection.",
          );
        wait = 15000;
      }
      if (alive) timer = setTimeout(read, wait);
    }
    void read();
    const clock = setInterval(() => setNow(Date.now()), 10000);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(clock);
    };
  }, [attempt]);
  const report = snapshot?.report;
  const expired = !snapshot?.deadline || now >= Date.parse(snapshot.deadline);
  const checking = snapshot?.phase === "confirming";
  return (
    <div className="dp">
      <div className="dp-meta">
        <span>
          <i
            className={"dot " + (!report || expired || error ? "amber" : "")}
          />
          {report
            ? "NSE close · " + asDate(report.asof)
            : "NSE MCP · Daily scan"}
        </span>
        <span>
          {snapshot?.deadline &&
            "Plan cutoff · " + asDate(snapshot.deadline) + " at 09:15 IST · "}
          Auto-check every 15 min
        </span>
      </div>
      {error || snapshot?.error ? (
        <div className="error" role="alert">
          {error || snapshot?.error}{" "}
          <button
            onClick={async () => {
              try {
                await api("nse/daily/retry", {});
              } catch {}
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : report ? (
        <Board key={report.asof} report={report} expired={expired} />
      ) : (
        <section className="panel dp-progress">
          <RefreshCw className="animate-spin" />
          <h2>
            {checking
              ? "Checking 50-session histories"
              : snapshot?.phase === "screening"
                ? "Screening NSE equities"
                : "Checking the latest published session"}
          </h2>
          {snapshot && (
            <>
              <progress
                value={checking ? snapshot.checked : snapshot.prefixes}
                max={checking ? snapshot.checks || 1 : snapshot.prefixCount}
              />
              <p>
                {num(snapshot.total, 0)} symbols found ·{" "}
                {checking
                  ? snapshot.checked +
                    " / " +
                    snapshot.checks +
                    " history checks"
                  : snapshot.prefixes +
                    " / " +
                    snapshot.prefixCount +
                    " ticker prefixes"}
              </p>
            </>
          )}
          <p>
            You can leave this page. The server will finish the scan and save
            the results.
          </p>
        </section>
      )}
      <footer>
        <a
          href="https://www.nseindia.in/nse-mcp"
          target="_blank"
          rel="noreferrer"
        >
          <ScanLine size={13} /> NSE MCP · Informational use
        </a>
        <span>
          Unadjusted daily prices · Check exchange holidays and corporate
          actions
        </span>
      </footer>
    </div>
  );
}
