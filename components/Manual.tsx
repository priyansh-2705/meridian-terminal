"use client";
import { useEffect, useState } from "react";
import { Modal } from "./Dialogs";
import StockIcon from "./StockIcon";
import { TickPrice } from "./TickPrice";
import { api, money } from "../lib/types";
import "./manual.css";

type Side = "buy" | "sell";
type Product = "Delivery" | "Intraday";
type Kind = "Market" | "Limit" | "Trigger";
type Plan = {
  entry: number;
  quantity: number;
  side: string;
  stop: number;
  target: number;
};
type Ticket = {
  symbol: string;
  qty: number;
  side: Side;
  product: Product;
  kind: Kind;
  price: number;
  stop?: number;
  target?: number;
  position?: string;
  request: string;
};
type Position = Ticket & {
  id: string;
  entry: number;
  mark: number;
  fresh: boolean;
  trade: number;
  pnl: number;
  entered: string;
};
type Pending = Ticket & { reserve: number; session: string };
type Log = Ticket & {
  at: string;
  status: string;
  filled?: number;
  fees?: number;
  pnl?: number;
  reason?: string;
};
type Account = {
  capital: number;
  equity: number;
  available: number;
  reserved: number;
  realized: number;
  positions: Position[];
  pending: Pending[];
  history: Log[];
  session: boolean;
  error?: string;
};
type Estimate = {
  fees: number;
  value: number;
  required: number;
  session: boolean;
  available: number;
};
type Props = { symbol: string; price?: number; plan?: Plan; day: boolean };
const path = "upstox/manual";
const stamp = (v: string | number) =>
  new Date(v).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const sideName = (s: Side) => (s === "buy" ? "Buy" : "Sell");
const amount = (n?: number) => (n == null ? "—" : money(n));
function useAccount() {
  const [book, set] = useState<Account>(),
    [error, fail] = useState(""),
    [generation, bump] = useState(0);
  useEffect(() => {
    let alive = true,
      t: ReturnType<typeof setTimeout>;
    async function check() {
      let delay = 5000;
      if (!document.hidden)
        try {
          const data = await api<Account>(path);
          if (alive) {
            set(data);
            fail(
              data.error ? "Manual monitor unavailable. Check the server." : "",
            );
          }
          delay =
            data.session && (data.positions.length || data.pending.length)
              ? 1500
              : 10000;
        } catch {
          if (alive) fail("Manual account unavailable. Check your connection.");
        }
      if (alive) t = setTimeout(check, delay);
    }
    check();
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [generation]);
  return { book, error, refresh: () => bump((n) => n + 1) };
}
function Pnl({ value }: { value: number }) {
  return (
    <b className={value < 0 ? "neg" : "pos"}>
      {value > 0 ? "+" : ""}
      {money(value)}
    </b>
  );
}
function Stats({ values }: { values: Record<string, React.ReactNode> }) {
  return (
    <div className="mt-stats">
      {Object.entries(values).map(([label, value]) => (
        <div key={label}>
          <small>{label}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}
function Entry({
  symbol,
  price,
  plan,
  day,
  book,
  side,
  position,
  close,
  refresh,
}: Props & {
  book: Account;
  side: Side;
  position?: Position;
  close: () => void;
  refresh: () => void;
}) {
  const [qty, count] = useState(String(position?.qty ?? 1)),
    [product, mode] = useState<Product>(
      position?.product ?? (day || side === "sell" ? "Intraday" : "Delivery"),
    );
  const [kind, type] = useState<Kind>(book.session ? "Market" : "Limit"),
    [limit, change] = useState<string | undefined>(
      price ? String(price) : undefined,
    ),
    [stop, risk] = useState(""),
    [target, goal] = useState("");
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [done, finish] = useState(""),
    [review, set] = useState<{ o: Ticket; e: Estimate }>();
  // Seed once if the ticket opened before the stock quote arrived.
  useEffect(() => {
    if (price) change((existing) => existing ?? String(price));
  }, [price]);
  const action = position
    ? side === "buy"
      ? "Cover short"
      : "Sell holding"
    : side === "sell"
      ? "Short sell"
      : "Buy";
  const entry = kind === "Market" ? price : Number(limit);
  function usePlan() {
    if (!plan) return;
    count(String(plan.quantity));
    change(String(plan.entry));
    risk(String(plan.stop));
    goal(String(plan.target));
    type(day ? "Trigger" : "Limit");
    mode(day ? "Intraday" : "Delivery");
    fail("");
  }
  async function submit() {
    if (busy) return;
    fail("");
    wait(true);
    try {
      if (review) {
        const result = await api<{ result: string }>(path + "/order", review.o);
        finish(result.result);
        refresh();
      } else {
        if (!entry || entry <= 0 || !Number.isInteger(+qty) || +qty <= 0)
          throw Error("Enter a positive price and whole shares.");
        const o: Ticket = {
          request: Array.from(crypto.getRandomValues(new Uint32Array(4))).join(
            "-",
          ),
          symbol,
          qty: +qty,
          product,
          kind,
          side,
          price: entry,
          position: position?.id,
          stop: stop ? +stop : undefined,
          target: target ? +target : undefined,
        };
        const e = await api<Estimate>(path + "/preview", o);
        if (kind === "Market" && !e.session)
          throw Error("Market closed. Choose Limit to queue an order.");
        set({ o, e });
      }
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={action + " · " + symbol}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="mt-ticket">
        <div className="mt-context">
          <span>Manual · Paper only</span>
          <span>NSE · {price ? <TickPrice value={price} /> : "—"}</span>
        </div>
        {done ? (
          <div role="status">
            <h3>Paper order · {done}</h3>
            <p>
              {done === "Pending"
                ? "Watch its status in Pending orders. No fill yet."
                : "See order history for the recorded price and fees."}
            </p>
            <a href="#manual-trades" onClick={close}>
              View manual portfolio →
            </a>
            <button className="mt-primary" onClick={close}>
              Done
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {review ? (
              <>
                <h3>Review paper order</h3>
                <p>
                  {action} {review.o.qty} × {symbol} · {product} · {kind}
                </p>
                <Stats
                  values={{
                    [kind === "Market" ? "Reference price" : kind + " price"]:
                      money(review.o.price),
                    "Order value": money(review.e.value),
                    ...(!position
                      ? {
                          "Stop-loss": amount(review.o.stop),
                          Target: amount(review.o.target),
                        }
                      : {}),
                    "Est. charges": money(review.e.fees),
                    "Capital required": money(review.e.required),
                  }}
                />
                <p>
                  {kind === "Market"
                    ? "Fills use a fresh observed trade. A move over 1% requires a new review."
                    : kind === "Trigger"
                      ? "Triggers on a fresh price at or beyond entry in the trade direction. The fill price may differ."
                      : "Fills only at your limit or better. Unfilled orders expire at the end of the eligible session."}
                </p>
                <button
                  type="button"
                  className="mt-edit"
                  disabled={busy}
                  onClick={() => {
                    set(undefined);
                    fail("");
                  }}
                >
                  Edit order
                </button>
              </>
            ) : (
              <>
                <div className="mt-modes">
                  {(["Delivery", "Intraday"] as Product[]).map((x) => (
                    <button
                      type="button"
                      key={x}
                      aria-pressed={x === product}
                      disabled={
                        !!position || (side === "sell" && x === "Delivery")
                      }
                      onClick={() => mode(x)}
                    >
                      {x}
                    </button>
                  ))}
                </div>
                {!position && plan && plan.side === side && (
                  <button type="button" className="mt-edit" onClick={usePlan}>
                    Use Meridian’s {day ? "intraday" : "swing"} plan
                  </button>
                )}
                <div className="mt-fields">
                  <label>
                    Order type
                    <select
                      value={kind}
                      onChange={(e) => type(e.target.value as Kind)}
                    >
                      <option>Market</option>
                      <option>Limit</option>
                      {!position && <option>Trigger</option>}
                    </select>
                  </label>
                  <label>
                    Quantity
                    <input
                      required
                      type="number"
                      min="1"
                      step="1"
                      max={position?.qty ?? 10000000}
                      value={qty}
                      onChange={(e) => count(e.target.value)}
                    />
                  </label>
                  {kind !== "Market" && (
                    <label className="mt-level">
                      {kind} price (₹)
                      <input
                        required
                        type="number"
                        step=".01"
                        min=".01"
                        value={limit ?? ""}
                        onChange={(e) => change(e.target.value)}
                      />
                    </label>
                  )}
                  {!position && (
                    <>
                      <label>
                        Stop-loss (₹)
                        <input
                          placeholder="Optional"
                          type="number"
                          min=".01"
                          step=".01"
                          value={stop}
                          onChange={(e) => risk(e.target.value)}
                        />
                      </label>
                      <label>
                        Target (₹)
                        <input
                          placeholder="Optional"
                          type="number"
                          min=".01"
                          step=".01"
                          value={target}
                          onChange={(e) => goal(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                </div>
                <Stats
                  values={{
                    "Free paper cash": money(book.available),
                    "Est. order value":
                      entry && +qty > 0 ? money(entry * +qty) : "—",
                  }}
                />
                {!book.session && (
                  <p>
                    {kind === "Market"
                      ? "Market closed. Choose Limit to queue."
                      : "Market closed · Queued orders wait for the next session."}
                  </p>
                )}
                {product === "Intraday" && (
                  <p>
                    {side === "sell" && !position ? "Opens a short. " : ""}
                    Square-off from 3:15 PM IST on a fresh quote.
                  </p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="neg">
                {error}
              </p>
            )}
            <div className="mt-submit">
              <button
                disabled={busy}
                className={"mt-primary " + side}
                type="submit"
              >
                {busy
                  ? "Checking…"
                  : review
                    ? "Confirm paper " + side
                    : "Review paper " + side}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
export function PaperActions(props: Props) {
  const { book, error, refresh } = useAccount();
  const [ticket, choose] = useState<{ side: Side; position?: Position }>();
  const p = book?.positions.find((x) => x.symbol === props.symbol),
    pending = book?.pending.find((x) => x.symbol === props.symbol);
  return (
    <div className="mt-actions">
      <div>
        {(["buy", "sell"] as Side[]).map((x) => (
          <button
            key={x}
            disabled={!book || !!error || !!pending || p?.side === x}
            onClick={() => choose({ side: x, position: p })}
            className={"mt-primary " + x}
          >
            {p && p.side !== x
              ? x === "buy"
                ? "Cover short"
                : "Sell holding"
              : "Paper " + sideName(x)}
          </button>
        ))}
      </div>
      <a href="#manual-trades">
        {error ||
          (pending
            ? "Pending · " + pending.kind + " × " + pending.qty
            : p
              ? "Manual · " + p.qty + " shares · " + money(p.pnl) + " P&L"
              : book
                ? "Manual · " + money(book.available) + " available"
                : "Loading manual account…")}{" "}
        ↗
      </a>
      {ticket && book && (
        <Entry
          {...props}
          book={book}
          side={ticket.side}
          position={ticket.position}
          refresh={refresh}
          close={() => choose(undefined)}
        />
      )}
    </div>
  );
}

export function ManualPortfolio() {
  const { book: b, error, refresh } = useAccount();
  const [exit, select] = useState<Position>(),
    [cancel, prompt] = useState<Pending>(),
    [failure, fail] = useState(""),
    [busy, set] = useState(false);
  async function remove() {
    if (!cancel || busy) return;
    set(true);
    fail("");
    try {
      await api(path + "/cancel/" + cancel.request, {});
      prompt(undefined);
      refresh();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      set(false);
    }
  }
  if (!b) return <p>{error || "Loading manual portfolio…"}</p>;
  const link = (x: Ticket) => (
    <a
      className="mt-symbol"
      href={"#stock?symbol=" + encodeURIComponent(x.symbol)}
    >
      <StockIcon symbol={x.symbol} />
      {x.symbol}
    </a>
  );
  return (
    <section className="mt-book">
      <h2>Manual portfolio</h2>
      <p>
        Paper only · Separate from the automatic test · Starting capital{" "}
        {money(b.capital)}
      </p>
      {error && <p className="neg">{error}</p>}
      <Stats
        values={{
          "Est. equity": money(b.equity),
          Available: money(b.available),
          "Pending reserve": money(b.reserved),
          "Realised P&L": <Pnl value={b.realized} />,
          "Open P&L": (
            <Pnl value={b.positions.reduce((sum, x) => sum + x.pnl, 0)} />
          ),
        }}
      />
      <h3>Open positions · {b.positions.length}</h3>
      {!b.positions.length && (
        <p>Open a stock and select Paper Buy or Paper Sell to practise.</p>
      )}
      {b.positions.map((p) => (
        <article key={p.id}>
          <header>
            {link(p)}
            <span>
              {p.product} · {p.side === "buy" ? "Long" : "Short"} × {p.qty}
            </span>
            <button onClick={() => select(p)}>Exit position</button>
          </header>
          <Stats
            values={{
              Entry: money(p.entry),
              [p.fresh ? "Last" : "Last saved"]: <TickPrice value={p.mark} />,
              Target: amount(p.target),
              "Stop-loss": amount(p.stop),
              "Est. net P&L": <Pnl value={p.pnl} />,
            }}
          />
          <small>
            Entered {stamp(p.entered)} · Mark {stamp(p.trade * 1000)} IST
            {!p.fresh ? " · Waiting for a fresh quote" : ""}
          </small>
        </article>
      ))}
      <h3>Pending orders · {b.pending.length}</h3>
      {!b.pending.length && <p>No pending orders.</p>}
      {b.pending.map((o) => (
        <article key={o.request}>
          <header>
            {link(o)}
            <span>
              {sideName(o.side)} {o.qty} · {o.product}
            </span>
            <button
              onClick={() => {
                prompt(o);
                fail("");
              }}
            >
              Cancel order
            </button>
          </header>
          <Stats
            values={{
              [o.kind]: money(o.price),
              Target: amount(o.target),
              "Stop-loss": amount(o.stop),
              Reserved: money(o.reserve),
              Session: o.session,
            }}
          />
        </article>
      ))}
      <h3>Order history</h3>
      {!b.history.length && (
        <p>Fills, cancellations and expired orders will appear here.</p>
      )}
      {b.history.map((o, i) => (
        <article key={o.request + i}>
          <header>
            {link(o)}
            <span>
              {o.status} · {sideName(o.side)} × {o.qty}
            </span>
            <small>{stamp(o.at)} IST</small>
          </header>
          <p>
            {o.product} · {o.kind} · {amount(o.filled ?? o.price)}{" "}
            {o.fees != null && " · Charges " + money(o.fees)}{" "}
            {o.pnl != null && <Pnl value={o.pnl} />} {o.reason}
          </p>
        </article>
      ))}
      <small>
        Latest 300 events. P&L includes estimated charges. Full fills use
        observed prices. A missed tick can delay or miss an exit. Keep the
        backend running.
      </small>
      {exit && (
        <Entry
          symbol={exit.symbol}
          price={b.positions.find((p) => p.id === exit.id)?.mark ?? exit.mark}
          day={exit.product === "Intraday"}
          book={b}
          side={exit.side === "buy" ? "sell" : "buy"}
          position={exit}
          close={() => select(undefined)}
          refresh={refresh}
        />
      )}
      {cancel && (
        <Modal title="Cancel paper order?" close={() => prompt(undefined)}>
          <div className="mt-ticket">
            <p>
              {cancel.symbol} · {sideName(cancel.side)} {cancel.qty} at{" "}
              {money(cancel.price)}
            </p>
            {failure && <p className="neg">{failure}</p>}
            <button
              className="mt-primary sell"
              disabled={busy}
              onClick={remove}
            >
              Confirm cancellation
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
