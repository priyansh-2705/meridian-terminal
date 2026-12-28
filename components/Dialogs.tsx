"use client";
import StockIcon from "./StockIcon";
import {
  ArrowUpRight,
  Check,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  api,
  clock,
  money,
  num,
  type Action,
  type Snapshot,
} from "../lib/types";

export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      aria-label={title}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="iconbtn" onClick={close} aria-label="Close dialog">
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function InstrumentDialog({
  s,
  mode,
  close,
  pick,
  action,
}: {
  s: Snapshot;
  mode: "search" | "watch";
  close: () => void;
  pick: (k: string) => void;
  action: Action;
}) {
  const [query, setQuery] = useState(""),
    [list, setList] = useState(s.watchlist),
    [busy, setBusy] = useState(false);
  const items = s.quotes.filter((q) =>
    (q.symbol + " " + q.name).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <Modal
      title={mode === "watch" ? "Manage watchlist" : "Find an instrument"}
      close={close}
    >
      <label className="searchbox">
        <Search size={16} />
        <input
          autoFocus
          placeholder="Search by symbol or company…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && mode === "search" && items[0]) {
              pick(items[0].symbol);
              close();
            }
          }}
        />
        <kbd>ESC</kbd>
      </label>
      <div className="result-list">
        {items.map((q) => (
          <button
            key={q.symbol}
            onClick={() => {
              if (mode === "watch")
                setList(
                  list.includes(q.symbol)
                    ? list.filter((k) => k !== q.symbol)
                    : [...list, q.symbol],
                );
              else {
                pick(q.symbol);
                close();
              }
            }}
          >
            <span>
              <b><StockIcon symbol={q.symbol} size={26}/>{q.symbol}</b>
              <small>
                {q.name} · {q.exchange}
              </small>
            </span>
            <span className="mono">{num(q.price)}</span>
            {mode === "watch" ? (
              list.includes(q.symbol) ? (
                <Check size={16} className="pos" />
              ) : (
                <Plus size={16} />
              )
            ) : (
              <ArrowUpRight size={14} />
            )}
          </button>
        ))}
        {!items.length && <p className="empty">No matching instruments.</p>}
      </div>
      {mode === "watch" && (
        <button
          className="primary wide"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            if (await action("watchlist", { symbols: list }, "Watchlist saved"))
              close();
            setBusy(false);
          }}
        >
          Save watchlist · {list.length} instruments
        </button>
      )}
    </Modal>
  );
}
export function Ticket({
  s,
  initial,
  close,
  refresh,
}: {
  s: Snapshot;
  initial: string;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const equities = s.quotes.filter((q) => q.sector !== "Index");
  const [symbol, setSymbol] = useState(
    equities.some((q) => q.symbol === initial) ? initial : equities[0].symbol,
  );
  const q = equities.find((x) => x.symbol === symbol)!;
  const [side, setSide] = useState("Buy"),
    [kind, setKind] = useState("Market"),
    [qty, setQty] = useState(1);
  const [stop, setStop] = useState(+(q.price * 0.99).toFixed(2)),
    [trigger, setTrigger] = useState(q.price),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState("");
  const [trailing, setTrailing] = useState(0);
  const [id, setId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  return (
    <Modal title="Paper order" close={close}>
      <form
        className="form-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          setBusy(true);
          try {
            const r = await api<{ status: string; reason: string }>("orders", {
              id,
              symbol,
              kind,
              side,
              quantity: qty,
              trigger,
              trailingPct: side === "Buy" ? trailing : 0,
              stop: side === "Buy" ? stop : 0,
              cursor: s.cursor,
            });
            if (r.status === "Rejected") {
              setError(r.reason);
              setId(crypto.randomUUID());
            } else
              setResult(
                r.status === "Pending"
                  ? "Order queued. Advance market replay to evaluate the fill."
                  : "Order status · " + r.status,
              );
            await refresh();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Instrument
          <select
            value={symbol}
            onChange={(e) => {
              const p = equities.find(
                (q) => q.symbol === e.target.value,
              )!.price;
              setSymbol(e.target.value);
              setStop(+(p * 0.99).toFixed(2));
              setTrigger(p);
            }}
          >
            {equities.map((x) => (
              <option key={x.symbol}>{x.symbol}</option>
            ))}
          </select>
        </label>
        <div className="ticket-quote">
          <b>{money(q.price)}</b>
          <span>Replay · {clock(s.asof)} IST</span>
        </div>
        <div className="segments big">
          {["Buy", "Sell"].map((v) => (
            <button
              key={v}
              type="button"
              className={v === side ? "selected" : ""}
              onClick={() => setSide(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="fields">
          <label>
            Order type
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {["Market", "Limit", "Stop"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Quantity
            <input
              type="number"
              min="1"
              required
              value={qty}
              onChange={(e) => setQty(+e.target.value)}
            />
          </label>
        </div>
        {kind !== "Market" && (
          <label>
            {kind} price (₹)
            <input
              type="number"
              step=".01"
              min=".01"
              required
              value={trigger}
              onChange={(e) => setTrigger(+e.target.value)}
            />
          </label>
        )}
        {side === "Buy" && (
          <label>
            Protective stop (₹)
            <input
              type="number"
              step=".01"
              min=".01"
              required
              value={stop}
              onChange={(e) => setStop(+e.target.value)}
            />
          </label>
        )}
        {side === "Buy" && (
          <details>
            <summary>Trailing stop</summary>
            <label>
              Trail from bar high (%) ? 0 disables
              <input
                aria-label="Trailing stop percentage"
                type="number"
                step=".1"
                min="0"
                max="25"
                value={trailing}
                onChange={(e) => setTrailing(+e.target.value)}
              />
            </label>
          </details>
        )}
        <div className="ticket-quote">
          <span>Estimated value</span>
          <b>{money(qty * (kind === "Market" ? q.price : trigger))}</b>
        </div>
        <p className="hint">
          <ShieldCheck size={14} />
          Virtual capital · 2 bps slippage · 5 bps fees
        </p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {result ? (
          <>
            <p role="status" className="success">
              {result}
            </p>
            <button type="button" className="secondary" onClick={close}>
              Done
            </button>
          </>
        ) : (
          <button disabled={busy} className="primary">
            {busy ? "Submitting…" : "Submit paper order"}
          </button>
        )}
      </form>
    </Modal>
  );
}
