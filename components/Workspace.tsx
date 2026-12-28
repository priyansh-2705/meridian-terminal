"use client";
import StockIcon from "./StockIcon";
import {
  Activity,
  ArrowRight,
  Bell,
  Database,
  Newspaper,
  NotebookPen,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import {
  api,
  clock,
  money,
  num,
  signed,
  type Action,
  type Risk,
  type Snapshot,
} from "../lib/types";
import { Modal } from "./Dialogs";
import { GrowwQuote } from "./GrowwQuote";
import { UpstoxPanel } from "./UpstoxPanel";
import { Headlines } from "./Overview";
import { Performance } from "./Performance";

const eq = (s: Snapshot) => s.quotes.filter((q) => q.sector !== "Index");
function Symbols({ s }: { s: Snapshot }) {
  return (
    <select name="symbol">
      {eq(s).map((q) => (
        <option key={q.symbol}>{q.symbol}</option>
      ))}
    </select>
  );
}
function Panel({
  title,
  icon: Icon,
  children,
  extra,
}: {
  title: string;
  icon: typeof Plus;
  children: React.ReactNode;
  extra?: React.ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <Icon />
          {title}
        </h2>
        {extra}
      </div>
      {children}
    </section>
  );
}
export function PortfolioView({ s, action }: { s: Snapshot; action: Action }) {
  const p = s.portfolio,
    [form, setForm] = useState(""),
    [tab, setTab] = useState("Positions");
  return (
    <>
      <div className="summary-grid">
        {[
          ["Portfolio value", money(p.equity)],
          ["Virtual cash", money(p.cash)],
          ["Unrealized P&L", signed(p.unrealized)],
          ["Realized P&L", signed(p.realized)],
        ].map(([k, v]) => (
          <div className="panel stat" key={k}>
            <small>{k}</small>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <Panel
        title="Paper portfolio"
        icon={Wallet}
        extra={
          <button
            className="secondary compact"
            onClick={() => setForm("holding")}
          >
            <Plus size={14} />
            Add holding
          </button>
        }
      >
        <div className="tabs">
          {["Positions", "Order history", "Performance", "Journal"].map((v) => (
            <button
              key={v}
              className={tab === v ? "active" : ""}
              onClick={() => setTab(v)}
            >
              {v}
            </button>
          ))}
        </div>
        {tab === "Positions" ? (
          <div className="scroll-table">
            <table>
              <thead>
                <tr>
                  {[
                    "Instrument",
                    "Sector",
                    "Quantity",
                    "Avg cost",
                    "Mark",
                    "Market value",
                    "P&L",
                    "Weight",
                  ].map((v) => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {p.positions.map((h) => (
                  <tr key={h.symbol}>
                    <td><StockIcon symbol={h.symbol}/>{h.symbol}</td>
                    <td>{h.sector}</td>
                    <td>{h.quantity}</td>
                    <td>{num(h.average)}</td>
                    <td>{num(h.price)}</td>
                    <td>{money(h.value)}</td>
                    <td className={h.pnl >= 0 ? "pos" : "neg"}>
                      {signed(h.pnl)}
                    </td>
                    <td>{num((h.value / p.equity) * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!p.positions.length && (
              <div className="empty prominent">
                <Wallet />
                <h3>No open positions</h3>
                <p>
                  Submit a paper order or add an existing holding at its cost
                  basis.
                </p>
              </div>
            )}
          </div>
        ) : tab === "Order history" ? (
          <div className="scroll-table">
            <table>
              <thead>
                <tr>
                  {[
                    "Instrument",
                    "Side",
                    "Type",
                    "Quantity",
                    "Fill price",
                    "Fee",
                    "Status",
                    "Details",
                  ].map((v) => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...s.orders].reverse().map((o) => (
                  <tr key={o.id}>
                    <td><StockIcon symbol={o.symbol}/>{o.symbol}</td>
                    <td>{o.side}</td>
                    <td>{o.kind}</td>
                    <td>{o.quantity}</td>
                    <td>{o.fill ? num(o.fill) : "—"}</td>
                    <td>{o.fee ? num(o.fee) : "—"}</td>
                    <td>{o.status}</td>
                    <td>
                      {o.status === "Pending" ? (
                        <button
                          onClick={() =>
                            action(
                              "orders/" + o.id + "/cancel",
                              {},
                              "Order cancelled",
                            )
                          }
                        >
                          Cancel
                        </button>
                      ) : (
                        o.reason || clock(o.submittedAt)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!s.orders.length && (
              <p className="empty">No paper orders submitted.</p>
            )}
          </div>
        ) : tab === "Performance" ? (
          <Performance s={s} />
        ) : (
          <div className="pad">
            <button className="secondary" onClick={() => setForm("journal")}>
              <NotebookPen size={14} />
              Add journal entry
            </button>
            {[...s.journal].reverse().map((v, i) => (
              <div className="list-item" key={i}>
                <time>{clock(v.at)} IST</time>
                <p>{v.text}</p>
              </div>
            ))}
          </div>
        )}
      </Panel>
      {form && (
        <Modal
          title={form === "holding" ? "Add existing holding" : "Journal entry"}
          close={() => setForm("")}
        >
          <form
            className="form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                await action(
                  form === "holding" ? "holdings" : "journal",
                  form === "holding"
                    ? {
                        symbol: f.get("symbol"),
                        average: +String(f.get("average")),
                        quantity: +String(f.get("quantity")),
                      }
                    : { text: f.get("text") },
                  "Saved",
                )
              )
                setForm("");
            }}
          >
            {form === "holding" ? (
              <>
                <label>
                  Instrument
                  <Symbols s={s} />
                </label>
                <label>
                  Quantity
                  <input name="quantity" type="number" min="1" required />
                </label>
                <label>
                  Average cost (₹)
                  <input
                    name="average"
                    type="number"
                    step=".01"
                    min=".01"
                    required
                  />
                </label>
                <p className="hint">
                  Adds a contributed holding to paper capital. Marks use replay
                  prices.
                </p>
              </>
            ) : (
              <label>
                Trading notes
                <textarea name="text" maxLength={2000} required rows={5} />
              </label>
            )}
            <button className="primary">Save</button>
          </form>
        </Modal>
      )}
    </>
  );
}
const limitLabels = {
  perTrade: "Risk per trade",
  perStock: "Single-stock exposure",
  portfolio: "Portfolio exposure",
  sector: "Sector exposure",
  dailyLoss: "Daily loss",
  drawdown: "Portfolio drawdown",
};
export function RiskView({ s, action }: { s: Snapshot; action: Action }) {
  const [v, setV] = useState<Risk>(s.risk),
    [reset, setReset] = useState(false);
  return (
    <div className="research-grid">
      <Panel title="Exposure limits" icon={ShieldCheck}>
        <form
          className="form-stack pad"
          onSubmit={(e) => {
            e.preventDefault();
            void action(
              "risk",
              { ...v, kill: s.risk.kill },
              "Risk limits saved",
            );
          }}
        >
          <div className="fields">
            {Object.entries(limitLabels).map(([k, label]) => (
              <label key={k}>
                {label} (%)
                <input
                  type="number"
                  step=".1"
                  required
                  min=".1"
                  value={v[k as keyof typeof limitLabels]}
                  onChange={(e) => setV({ ...v, [k]: +e.target.value })}
                />
              </label>
            ))}
          </div>
          <button className="primary">Save risk limits</button>
        </form>
      </Panel>
      <div className="stack">
        <Panel title="Emergency stop" icon={Activity}>
          <div className="pad">
            <p className="body-copy">
              Pauses new entries and cancels pending buys. Protective stops and
              position reductions remain available.
            </p>
            <button
              className="secondary"
              onClick={() =>
                action(
                  "risk",
                  { ...s.risk, kill: !s.risk.kill },
                  s.risk.kill
                    ? "Paper entries resumed"
                    : "Emergency stop activated",
                )
              }
            >
              {s.risk.kill ? "Resume paper entries" : "Activate emergency stop"}
            </button>
          </div>
        </Panel>
        <Panel title="Paper account" icon={Wallet}>
          <div className="pad">
            <p className="body-copy">
              Starting capital {money(s.portfolio.capital)} · Long-only cash
              account
            </p>
            <button className="secondary" onClick={() => setReset(true)}>
              Reset simulation
            </button>
          </div>
        </Panel>
      </div>
      {reset && (
        <Modal title="Reset paper account" close={() => setReset(false)}>
          <form
            className="form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                await action(
                  "reset",
                  {
                    capital: Number(f.get("capital")),
                    confirm: f.get("confirm"),
                  },
                  "Simulation reset",
                )
              )
                setReset(false);
            }}
          >
            <p className="body-copy">
              This clears paper positions, orders, alerts and journal entries,
              and rewinds the replay.
            </p>
            <label>
              Virtual capital (₹)
              <input
                required
                type="number"
                min={1000}
                name="capital"
                defaultValue={1000000}
              />
            </label>
            <label>
              Type RESET to confirm
              <input name="confirm" pattern="RESET" required />
            </label>
            <button className="secondary">Reset account</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
export function AlertsView({ s, action }: { s: Snapshot; action: Action }) {
  return (
    <div className="research-grid">
      <Panel title="Create an alert" icon={Bell}>
        <form
          className="form-stack pad"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void action(
              "alerts",
              { ...Object.fromEntries(f), value: Number(f.get("value")) },
              "Alert created",
            );
          }}
        >
          <label>
            Instrument
            <Symbols s={s} />
          </label>
          <label>
            Metric
            <select name="field">
              <option value="price">Price (₹)</option>
              <option value="rvol">Relative volume</option>
              <option value="pct">Session change (%)</option>
              <option value="rsi">RSI 14</option>
            </select>
          </label>
          <div className="fields">
            <label>
              Direction
              <select name="direction">
                <option>Above</option>
                <option>Below</option>
              </select>
            </label>
            <label>
              Threshold
              <input required type="number" step="any" name="value" />
            </label>
          </div>
          <button className="primary">
            <Plus size={14} />
            Create alert
          </button>
        </form>
      </Panel>
      <Panel title="Alert monitor" icon={Radio}>
        {!s.alerts.length ? (
          <div className="empty prominent">
            <Bell />
            <h3>No active alerts</h3>
            <p>Conditions are checked once per replay minute.</p>
          </div>
        ) : (
          s.alerts.map((a) => (
            <div className="list-item" key={a.id}>
              <strong>{a.symbol}</strong>
              <p>
                {a.field} {a.direction.toLowerCase()} {a.value}
              </p>
              <span className="quiet-tag">
                {a.fired ? "Triggered · " + clock(a.at!) + " IST" : "Watching"}
              </span>
            </div>
          ))
        )}
      </Panel>
    </div>
  );
}
export function NewsView({ s, action }: { s: Snapshot; action: Action }) {
  return (
    <div className="stack">
      <Panel
        title="Sourced news"
        icon={Newspaper}
        extra={
          <button
            className="secondary compact"
            onClick={() => action("news/sync", {}, "News feed synchronized")}
          >
            <RefreshCw size={13} />
            Sync feed
          </button>
        }
      >
        {s.articles.length ? (
          s.articles.map((n, i) => (
            <article key={n.url} className="list-item">
              <small>
                {n.symbol || "Market-wide"} · {n.source} ·{" "}
                {new Date(n.published).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
              </small>
              <h3>
                <a href={n.url} target="_blank" rel="noreferrer">
                  {n.title} ↗
                </a>
              </h3>
              <p>{n.body}</p>
              {n.financial_context && (
                <p>
                  Disclosed amount ?{" "}
                  {num(
                    (100 * n.financial_context.amount_inr) /
                      n.financial_context.basis_inr,
                  )}
                  % of {n.financial_context.basis.toLowerCase()} ?{" "}
                  <a
                    href={n.financial_context.source_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Denominator source ?
                  </a>
                </p>
              )}
              {n.analysis ? (
                <>
                  <b>
                    {n.analysis.sentiment} · {n.analysis.materiality}{" "}
                    materiality
                  </b>
                  <p>
                    {n.analysis.category} ? {n.analysis.duration}
                  </p>
                  <p>{n.analysis.reasoning}</p>
                  <blockquote>{n.analysis.evidence}</blockquote>
                  <p>Uncertainty · {n.analysis.uncertainty}</p>
                </>
              ) : (
                <button
                  className="secondary compact"
                  onClick={() =>
                    action("news/" + i + "/analyze", {}, "Analysis complete")
                  }
                >
                  Analyze document
                </button>
              )}
            </article>
          ))
        ) : (
          <div className="empty prominent">
            <Newspaper />
            <h3>No authorized news loaded</h3>
            <p>
              Import the archived government release or configure an authorized
              news feed.
            </p>
            <button
              className="secondary"
              onClick={() =>
                action("news/historical", {}, "Historical release imported")
              }
            >
              Load historical release
            </button>
          </div>
        )}
      </Panel>
      <Headlines
        s={s}
        open={() =>
          document
            .querySelector("main")
            ?.scrollTo({ top: 0, behavior: "smooth" })
        }
      />
    </div>
  );
}
export function Setups({
  s,
  ticket,
}: {
  s: Snapshot;
  ticket: (k: string) => void;
}) {
  const [focus, setFocus] = useState(""),
    rows = [...s.opportunities].sort((a, b) => b.score - a.score),
    a = rows.find((x) => x.symbol === focus);
  return (
    <Panel title="Opportunity scores" icon={Activity}>
      <p className="pad hint">
        Rule-based technical evidence · 0–100 points · Scores are uncalibrated.{" "}
        {s.source.includes("Upstox") &&
          !rows.length &&
          "Waiting for recent trades and complete history. No setups available."}
      </p>
      <div className="scroll-table">
        <table>
          <thead>
            <tr>
              {[
                "Instrument",
                "Bias",
                "Score",
                s.source.includes("Upstox") ? "Last price" : "Replay price",
                "Evidence",
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.symbol}>
                <td><StockIcon symbol={a.symbol}/>{a.symbol}</td>
                <td
                  className={
                    a.bias === "Bullish"
                      ? "pos"
                      : a.bias === "Bearish"
                        ? "neg"
                        : ""
                  }
                >
                  {a.bias}
                </td>
                <td>{a.score}</td>
                <td>{money(a.entry)}</td>
                <td>
                  <button
                    className="textbtn"
                    onClick={() => setFocus(a.symbol)}
                  >
                    Inspect <ArrowRight size={12} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {a && (
        <Modal title={a.symbol + " · " + a.bias} close={() => setFocus("")}>
          <div className="form-stack">
            {Object.entries(a.factors).map(([k, v]) => (
              <div className="ticket-quote" key={k}>
                <span>{k}</span>
                <b>{v} pts</b>
              </div>
            ))}
            {a.bias !== "No trade" && (
              <p className="body-copy">
                Reference entry {money(a.entry)} · Stop {money(a.stop)} · Target{" "}
                {money(a.target)} · 2:1 reward/risk · At most {a.quantity}{" "}
                shares · {a.holding}
              </p>
            )}
            <p>{a.condition}</p>
            <p>{a.invalidation}</p>
            <p className="hint">{a.uncertainty}</p>
            {!s.source.includes("Upstox") && a.bias === "Bullish" && (
              <button
                className="primary"
                onClick={() => {
                  setFocus("");
                  ticket(a.symbol);
                }}
              >
                Open paper ticket
              </button>
            )}
          </div>
        </Modal>
      )}
    </Panel>
  );
}
export function Connections({ s }: { s: Snapshot }) {
  const [result, setResult] = useState(""),
    [sym, setSym] = useState("RELIANCE");
  return (
    <Panel title="Data connections" icon={Database}>
      <div className="list-item">
        <span className="mode-chip">
          <i className="dot" />
          {s.connections.upstox ? "Paper only" : "Active"}
        </span>
        <h3>Meridian synthetic replay</h3>
        <p>18 February 2025 · 24 instruments · Isolated paper environment</p>
      </div>
      <div className="list-item">
        <a className="secondary compact float-right" href="#nse-market">
          Open NSE market
        </a>
        <h3>NSE MCP</h3>
        <p>
          Public delayed quotes and end-of-day research · No credentials
          required
        </p>
      </div>
      <UpstoxPanel configured={s.connections.upstox} />
      <GrowwQuote
        configured={s.connections.groww}
        symbols={eq(s).map((q) => q.symbol)}
      />
      {[
        [
          "Authorized news feed",
          s.connections.news,
          "NEWS_FEED_URL and optional NEWS_FEED_TOKEN",
        ],
        [
          "AI analysis (Gemini / Groq / OpenAI)",
          s.connections.ai,
          "GEMINI_API_KEY (free), GROQ_API_KEY (free), or OPENAI_API_KEY",
        ],
        [
          "Zerodha Kite quotes",
          s.connections.kite,
          "KITE_API_KEY and KITE_ACCESS_TOKEN",
        ],
      ].map(([k, enabled, vars]) => (
        <div key={String(k)} className="list-item">
          <span className="quiet-tag">
            {enabled ? "Configured" : "Unconfigured"}
          </span>
          <h3>{k}</h3>
          <p>
            Server environment · <code>{vars}</code>
          </p>
        </div>
      ))}
      <div className="filterbar">
        <select
          aria-label="Kite instrument"
          value={sym}
          onChange={(e) => setSym(e.target.value)}
        >
          {eq(s).map((q) => (
            <option key={q.symbol}>{q.symbol}</option>
          ))}
        </select>
        <button
          className="secondary"
          onClick={async () => {
            try {
              const q = await api<{
                price: number;
                source: string;
                asof: string;
                freshness: string;
              }>("connections/kite/" + sym);
              setResult(
                q.source +
                  " · " +
                  money(q.price) +
                  " · " +
                  q.asof +
                  " · " +
                  q.freshness,
              );
            } catch (e) {
              setResult((e as Error).message);
            }
          }}
        >
          Check broker quote
        </button>
      </div>
      {result && <p className="pad hint">{result}</p>}
    </Panel>
  );
}
export function Copilot({ s, symbol }: { s: Snapshot; symbol: string }) {
  const [input, setInput] = useState(""),
    [history, setHistory] = useState<
      { q: string; a: string; source: string }[]
    >([]),
    [busy, setBusy] = useState(false);
  async function ask(q: string) {
    if (!q.trim() || busy) return;
    setInput("");
    setBusy(true);
    try {
      const r = await api<{ answer: string; source: string; asof: number }>(
        "copilot",
        { question: q, symbol },
      );
      setHistory((h) => [
        ...h,
        {
          q,
          a: r.answer,
          source: r.source.includes("Upstox")
            ? r.source
            : r.source + " · " + clock(r.asof) + " IST",
        },
      ]);
    } catch (e) {
      setHistory((h) => [
        ...h,
        { q, a: (e as Error).message, source: "Connection error" },
      ]);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title="Trading copilot"
      icon={Sparkles}
      extra={
        <span className="quiet-tag">
          {s.connections.ai ? "AI connected (read-only)" : "Local data lookup"}
        </span>
      }
    >
      <div className="pad form-stack">
        {!history.length && (
          <div className="empty prominent">
            <Sparkles />
            <h3>Explore your workspace</h3>
            <p>
              Look up market readings, setup factors and paper portfolio risk.
            </p>
          </div>
        )}
        {history.map((m, i) => (
          <div key={i} className="chat">
            <b>{m.q}</b>
            <p>{m.a}</p>
            <small>{m.source}</small>
          </div>
        ))}
        <div className="suggestions">
          {[
            "What is my portfolio risk?",
            "Show the RSI for " + symbol,
            "Explain the RELIANCE setup",
          ].map((x) => (
            <button
              key={x}
              className="secondary"
              disabled={busy}
              onClick={() => ask(x)}
            >
              {x}
            </button>
          ))}
        </div>
        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(input);
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about this workspace…"
            required
            minLength={2}
            maxLength={600}
          />
          <button
            className="primary"
            disabled={busy}
            aria-label="Send question"
          >
            <Send size={15} />
          </button>
        </form>
        {busy && <p className="hint">Looking up workspace data…</p>}
      </div>
    </Panel>
  );
}
