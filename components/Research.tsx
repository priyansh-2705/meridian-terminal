"use client";
import IntradaySpark from "./IntradaySpark";
import StockIcon from "./StockIcon";
import {
  ChartNoAxesCombined,
  FlaskConical,
  Play,
  Save,
  ScanLine,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useState } from "react";
import {
  api,
  clock,
  money,
  num,
  signed,
  type Action,
  type Preset,
  type Snapshot,
} from "../lib/types";
import { Modal } from "./Dialogs";
import { Spark } from "./visuals";

export function Scanner({
  s,
  action,
  pick,
  initialSector,
}: {
  s: Snapshot;
  action: Action;
  pick: (k: string) => void;
  initialSector: string;
}) {
  const [filter, setFilter] = useState<Preset>({
      name: "",
      field: "price",
      direction: "Above",
      value: 0,
      sector: initialSector,
    }),
    [search, setSearch] = useState(""),
    [save, setSave] = useState(false);
  const [sort, setSort] = useState<"pct" | "rvol" | "rsi" | "price">("pct"),
    [asc, setAsc] = useState(false);
  const eq = s.quotes.filter((q) => q.sector !== "Index");
  const rows = eq
    .filter(
      (q) =>
        q[filter.field] != null &&
        (!filter.sector || q.sector === filter.sector) &&
        (q.symbol + " " + q.name)
          .toLowerCase()
          .includes(search.toLowerCase()) &&
        (filter.direction === "Above"
          ? q[filter.field] >= filter.value
          : q[filter.field] <= filter.value),
    )
    .sort((a, b) => (asc ? 1 : -1) * (a[sort] - b[sort]));
  const set = (patch: Partial<Preset>) => setFilter({ ...filter, ...patch });
  const presets: Preset[] = [
    {
      name: "All equities",
      field: "price",
      direction: "Above",
      value: 0,
      sector: "",
    },
    {
      name: "Momentum",
      field: "pct",
      direction: "Above",
      value: 1,
      sector: "",
    },
    {
      name: "Volume spike",
      field: "rvol",
      direction: "Above",
      value: 1.5,
      sector: "",
    },
    { name: "Bearish", field: "pct", direction: "Below", value: 0, sector: "" },
    ...s.presets,
  ];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <ScanLine />
          Equity scanner
        </h2>
        <span className="quiet-tag">{rows.length} matches</span>
      </div>
      <div className="filterbar">
        <label className="searchbox">
          <Search size={15} />
          <input
            placeholder="Filter symbols…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select
          aria-label="Scanner preset"
          value={
            presets.find(
              (p) =>
                p.field === filter.field &&
                p.direction === filter.direction &&
                p.sector === filter.sector &&
                p.value === filter.value,
            )?.name || ""
          }
          onChange={(e) =>
            setFilter(presets.find((p) => p.name === e.target.value)!)
          }
        >
          <option value="" disabled>
            Custom rule
          </option>
          {presets.map((p, i) => (
            <option key={i}>{p.name}</option>
          ))}
        </select>
        <button className="secondary" onClick={() => setSave(true)}>
          <Save size={14} />
          Save preset
        </button>
      </div>
      <div className="filterbar rules">
        <SlidersHorizontal size={14} />
        <select
          aria-label="Filter field"
          value={filter.field}
          onChange={(e) => set({ field: e.target.value as Preset["field"] })}
        >
          {Object.entries({
            price: "Price",
            pct: "Change %",
            rvol: "Relative volume",
            rsi: "RSI",
            macd: "MACD",
            volume: "Volume",
            atr: "ATR",
            volatility: "Volatility",
            vwap: "VWAP",
            sma: "SMA 20",
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          aria-label="Comparison"
          value={filter.direction}
          onChange={(e) =>
            set({ direction: e.target.value as Preset["direction"] })
          }
        >
          <option>Above</option>
          <option>Below</option>
        </select>
        <input
          aria-label="Filter threshold"
          type="number"
          step="any"
          value={filter.value}
          onChange={(e) => set({ value: +e.target.value })}
        />
        <select
          aria-label="Sector"
          value={filter.sector}
          onChange={(e) => set({ sector: e.target.value })}
        >
          <option value="">All sectors</option>
          {[...new Set(eq.map((q) => q.sector))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </div>
      <div className="scroll-table">
        <table>
          <thead>
            <tr>
              <th>Instrument</th>
              <th>Sector</th>
              {(["price", "pct", "rvol", "rsi"] as const).map((k, i) => (
                <th key={k}>
                  <button
                    onClick={() => {
                      setAsc(sort === k ? !asc : false);
                      setSort(k);
                    }}
                  >
                    {["Price", "Change %", "Rel vol", "RSI 14"][i]}{" "}
                    {sort === k ? (asc ? "↑" : "↓") : ""}
                  </button>
                </th>
              ))}
              <th>Session</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => (
              <tr key={q.symbol}>
                <td>
                  <button className="symbol-btn" onClick={() => pick(q.symbol)}>
                    <StockIcon symbol={q.symbol}/>{q.symbol}
                    <small>
                      {q.source.includes("Upstox") ? q.freshness : q.name}
                    </small>
                  </button>
                </td>
                <td>{q.sector}</td>
                <td>{num(q.price)}</td>
                <td className={q.pct >= 0 ? "pos" : "neg"}>{signed(q.pct)}%</td>
                <td>{q.rvol == null ? "—" : num(q.rvol) + "×"}</td>
                <td>{q.rsi == null ? "—" : num(q.rsi, 1)}</td>
                <td className="sparkcell">
                  <IntradaySpark symbol={q.symbol} quote={q} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="empty">No instruments meet these conditions.</p>
        )}
      </div>
      {save && (
        <Modal title="Save scanner preset" close={() => setSave(false)}>
          <form
            className="form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await action("presets", filter, "Scanner preset saved"))
                setSave(false);
            }}
          >
            <label>
              Preset name
              <input
                autoFocus
                required
                maxLength={48}
                value={filter.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </label>
            <button className="primary">Save preset</button>
          </form>
        </Modal>
      )}
    </section>
  );
}
type Report = {
  totalReturn: number;
  drawdown: number;
  ending: number;
  winRate: number | null;
  expectancy: number | null;
  profitFactor: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  curve: { value: number }[];
  trades: {
    opened: number;
    closed: number;
    entry: number;
    exit: number;
    quantity: number;
    pnl: number;
    reason: string;
  }[];
  assumptions: {
    symbol: string;
    strategy: string;
    fees: number;
    slippage: number;
    holdout: boolean;
  };
};
export function Strategies({ s }: { s: Snapshot }) {
  const [strategy, setStrategy] = useState(s.strategies[0]),
    [rules, setRules] = useState(["Above VWAP"]),
    [report, setReport] = useState<Report | null>(null),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  return (
    <div className="research-grid">
      <section className="panel">
        <div className="panel-head">
          <h2>
            <FlaskConical />
            Strategy configuration
          </h2>
        </div>
        <form
          className="form-stack pad"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setBusy(true);
            setErr("");
            try {
              setReport(
                await api<Report>("backtest", {
                  symbol: f.get("symbol"),
                  strategy,
                  rules,
                  logic: f.get("logic") || "AND",
                  holdout: f.has("holdout"),
                  ...Object.fromEntries(
                    [
                      "capital",
                      "fees",
                      "slippage",
                      "fast",
                      "slow",
                      "allocation",
                      "stop",
                      "target",
                    ].map((k) => [k, Number(f.get(k))]),
                  ),
                }),
              );
            } catch (e) {
              setErr((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Strategy
            <select
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
            >
              {s.strategies.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Instrument
            <select name="symbol">
              {s.quotes
                .filter((q) => q.sector !== "Index")
                .map((q) => (
                  <option key={q.symbol}>{q.symbol}</option>
                ))}
            </select>
          </label>
          {strategy === "Custom rules" && (
            <>
              <label>
                Combine conditions
                <select name="logic">
                  <option>AND</option>
                  <option>OR</option>
                </select>
              </label>
              {[
                "Above VWAP",
                "Relative volume > 1.5",
                "Positive MACD",
                "RSI below 35",
              ].map((x) => (
                <label className="checkrow" key={x}>
                  <input
                    type="checkbox"
                    checked={rules.includes(x)}
                    onChange={(e) =>
                      setRules(
                        e.target.checked
                          ? [...rules, x]
                          : rules.filter((r) => r !== x),
                      )
                    }
                  />
                  {x}
                </label>
              ))}
            </>
          )}
          <div className="fields">
            {[
              ["capital", "Initial capital (₹)", 100000],
              ["allocation", "Allocation (%)", 10],
              ["fast", "Fast period", 5],
              ["slow", "Slow period", 20],
              ["fees", "Fees (bps)", 5],
              ["slippage", "Slippage (bps)", 2],
              ["stop", "Stop (%)", 0.4],
              ["target", "Target (%)", 0.8],
            ].map(([key, label, value]) => (
              <label key={key}>
                {label}
                <input
                  required
                  name={String(key)}
                  type="number"
                  step="any"
                  defaultValue={value}
                />
              </label>
            ))}
          </div>
          <label className="checkrow">
            <input type="checkbox" name="holdout" />
            Test on final 30% of replay
          </label>
          {err && <p className="error">{err}</p>}
          <button className="primary" disabled={busy}>
            <Play size={14} />
            {busy ? "Running backtest…" : "Run backtest"}
          </button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>
            <ChartNoAxesCombined />
            Backtest results
          </h2>
        </div>
        {!report ? (
          <div className="empty prominent">
            <FlaskConical />
            <h3>No run selected</h3>
            <p>Run a strategy against the completed bars in this replay.</p>
          </div>
        ) : (
          <div className="pad">
            <p className="hint">
              {report.assumptions.symbol} · {report.assumptions.strategy} ·{" "}
              {report.assumptions.holdout ? "Held-out segment" : "Full replay"}{" "}
              · {report.assumptions.fees} bps fees /{" "}
              {report.assumptions.slippage} bps slippage
            </p>
            <div className="metric-grid">
              {[
                ["Total return", signed(report.totalReturn) + "%"],
                ["Max drawdown", num(report.drawdown) + "%"],
                [
                  "Win rate",
                  report.winRate === null ? "—" : num(report.winRate, 1) + "%",
                ],
                ["End equity", money(report.ending)],
                [
                  "Profit factor",
                  report.profitFactor === null ? "—" : num(report.profitFactor),
                ],
                [
                  "Expectancy",
                  report.expectancy === null ? "—" : money(report.expectancy),
                ],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <b>{v}</b>
                </div>
              ))}
            </div>
            <h3>Equity curve</h3>
            <div className="equity-spark">
              <Spark
                values={report.curve.map((x) => x.value)}
                positive={report.totalReturn >= 0}
                fill
              />
            </div>
            <h3>Trades · {report.trades.length}</h3>
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    {[
                      "Time IST",
                      "Qty",
                      "Entry",
                      "Exit",
                      "Net P&L",
                      "Exit reason",
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.trades.map((t, i) => (
                    <tr key={i}>
                      <td>
                        {clock(t.opened)}–{clock(t.closed)}
                      </td>
                      <td>{t.quantity}</td>
                      <td>{num(t.entry)}</td>
                      <td>{num(t.exit)}</td>
                      <td className={t.pnl >= 0 ? "pos" : "neg"}>
                        {signed(t.pnl)}
                      </td>
                      <td>{t.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!report.trades.length && (
              <p className="empty">No qualifying entries in this sample.</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
