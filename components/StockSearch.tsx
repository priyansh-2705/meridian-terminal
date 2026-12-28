"use client";
import { useEffect, useRef, useState, useMemo } from "react";
import {
  Search,
  X,
  History,
  TrendingUp,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
} from "lucide-react";
import StockIcon from "./StockIcon";
import { money, signed, type Quote } from "../lib/types";
import "./search.css";

const labels: Record<string, string> = {
  "Market overview": "Terminal",
  Opportunities: "Intraday",
  "Swing plans": "Swing",
  "Paper trades": "Portfolio",
  "Stock scanner": "Scanner",
  "Market check": "Market check",
};
const primary = [
  "Explore",
  "Opportunities",
  "Swing plans",
  "Paper trades",
  "Stock scanner",
  "Watchlist",
  "Market check",
  "Market overview",
];
const normalize = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");
const clean = (s: string) =>
  s
    .replace(/\s+(LTD\.?|LIMITED)$/i, "")
    .replace(/\b(OF|AND|THE)\b/g, (w) => w.toLowerCase())
    .replace(/[A-Z]{4,}/g, (w) => w[0] + w.slice(1).toLowerCase());
type Entry = { symbol: string; name: string; key: string; title: string };
const entry = (symbol: string, name: string): Entry => ({
  symbol,
  name,
  key: normalize(symbol),
  title: normalize(name),
});
let directory: Promise<Entry[]> | undefined,
  loaded = "";
function companies() {
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  if (!directory || loaded !== today) {
    loaded = today;
    directory = fetch("/api/upstox/companies", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: string[][] = await r.json();
        if (!Array.isArray(data) || !data.length) throw Error();
        return data.map(([k, n]) => entry(k, clean(n)));
      })
      .catch(async () => {
        const snapshot = (await import("../lib/searchFallback.json")).default;
        return snapshot.map(([k, n]) => entry(k, clean(n)));
      });
  }
  return directory;
}
function rank(e: Entry, q: string, raw: string) {
  if (e.symbol === raw) return 0;
  if (e.key === q || e.title === q) return 1;
  if (e.key.startsWith(q)) return 2;
  if (e.title.startsWith(q)) return 3;
  if (e.key.includes(q)) return 4;
  return e.title.includes(q) ? 5 : 6;
}
export default function StockSearch({
  live,
  quotes,
  history,
  pages,
  nav,
  pick,
  close,
}: {
  live: boolean;
  quotes: Quote[];
  history: string[];
  pages: string[];
  nav: (s: string) => void;
  pick: (s: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    rail = useRef<HTMLDivElement>(null),
    list = useRef<HTMLDivElement>(null);
  const [limit, expand] = useState(60),
    [text, setText] = useState(""),
    [stockList, setStocks] = useState<Entry[]>([]),
    [cursor, select] = useState(-1),
    [scroll, setScroll] = useState([false, false]);
  const raw = text.trim().toUpperCase(),
    q = normalize(raw);
  const shortcuts = [
    ...new Set([...primary.filter((p) => pages.includes(p)), ...pages]),
  ];
  const matches = shortcuts.filter(
    (p) => q && normalize(p + " " + (labels[p] || "")).includes(q),
  );
  const links = matches.length ? matches : shortcuts;
  function measure() {
    const r = rail.current!;
    setScroll([
      r.scrollLeft > 2,
      r.scrollLeft + r.clientWidth < r.scrollWidth - 2,
    ]);
  }
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    input.current?.focus();
    const o = new ResizeObserver(measure);
    o.observe(rail.current!);
    return () => {
      o.disconnect();
      d.close();
    };
  }, []);
  useEffect(() => {
    let active = true;
    if (live)
      companies().then((rows) => {
        if (active) setStocks(rows);
      });
    return () => {
      active = false;
    };
  }, [live]);
  useEffect(() => {
    rail.current!.scrollLeft = 0;
    measure();
    list.current!.scrollTop = 0;
  }, [text, live]);
  const available = useMemo(
    () => new Map(stockList.map((e) => [e.symbol, e])),
    [stockList],
  );
  const lookup = new Map(quotes.map((v) => [v.symbol, v]));
  const local = quotes.map((v) => entry(v.symbol, v.name));
  const results = useMemo(
    () =>
      q
        ? stockList
            .map((e) => ({ e, r: rank(e, q, raw) }))
            .filter((x) => x.r < 6)
            .sort((a, b) => a.r - b.r || a.e.symbol.length - b.e.symbol.length)
            .map((x) => x.e)
        : [],
    [q, raw, stockList],
  );
  const recent = history
    .map((k) => local.find((e) => e.symbol === k) || available.get(k))
    .filter((x): x is Entry => !!x)
    .slice(0, 5);
  const focus = local
    .filter(
      (e) => lookup.get(e.symbol)?.sector !== "Index" && !recent.includes(e),
    )
    .sort(
      (a, b) =>
        Math.abs(lookup.get(b.symbol)!.pct) -
        Math.abs(lookup.get(a.symbol)!.pct),
    )
    .slice(0, 6);
  const hits = Array.from(
    new Map(
      [...results, ...local.filter((e) => rank(e, q, raw) < 6)].map((e) => [
        e.symbol,
        e,
      ]),
    ).values(),
  ).sort(
    (a, b) =>
      rank(a, q, raw) - rank(b, q, raw) || a.symbol.length - b.symbol.length,
  );
  const rows = raw ? (q ? hits : []) : [...recent, ...focus];
  const exact =
    live &&
    /^[A-Z0-9][A-Z0-9&.-]{1,29}$/.test(raw) &&
    !rows.length &&
    !matches.length;
  const selected = cursor >= 0 ? cursor : raw && rows.length ? 0 : -1;
  function change(v: string) {
    expand(60);
    setText(v);
    select(-1);
  }
  function move(step: number) {
    const n = Math.min(rows.length, limit);
    if (!n) return;
    const next =
      selected < 0 ? (step > 0 ? 0 : n - 1) : (selected + step + n) % n;
    select(next);
    document
      .getElementById("ms-hit-" + next)
      ?.scrollIntoView({ block: "nearest" });
  }
  return (
    <dialog
      className="meridian-search"
      ref={dialog}
      aria-label="Search Meridian"
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="ms-shell">
        <div className="ms-field">
          <Search size={20} />
          <input
            ref={input}
            autoComplete="off"
            placeholder="Search stocks or jump to a page"
            aria-label="Search by company, symbol or page"
            role="combobox"
            aria-controls="ms-list"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-activedescendant={
              selected >= 0 ? "ms-hit-" + selected : undefined
            }
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
              }
              if (e.key === "Enter") {
                e.preventDefault();
                if (
                  cursor < 0 &&
                  matches.length &&
                  [matches[0], labels[matches[0]]].some(
                    (p) => p && normalize(p) === q,
                  ) &&
                  rows[0]?.key !== q
                )
                  nav(matches[0]);
                else if (rows[selected]) pick(rows[selected].symbol);
                else if (matches.length) nav(matches[0]);
                else if (exact) pick(raw);
              }
            }}
          />
          {text && (
            <button
              aria-label="Clear search"
              onClick={() => {
                change("");
                input.current?.focus();
              }}
            >
              <X size={17} />
            </button>
          )}
          <button className="ms-esc" aria-label="Close search" onClick={close}>
            Esc
          </button>
        </div>
        <div className="ms-nav">
          {scroll[0] && (
            <button
              aria-label="Previous pages"
              onClick={() =>
                rail.current?.scrollBy({ left: -390, behavior: "smooth" })
              }
            >
              <ChevronLeft size={17} />
            </button>
          )}
          <div className="ms-rail" ref={rail} onScroll={measure}>
            {links.map((p) => (
              <button key={p} title={p} onClick={() => nav(p)}>
                {live ? labels[p] || p : p}
              </button>
            ))}
          </div>
          {scroll[1] && (
            <button
              aria-label="More pages"
              onClick={() =>
                rail.current?.scrollBy({ left: 390, behavior: "smooth" })
              }
            >
              <ChevronRight size={17} />
            </button>
          )}
        </div>
        <div
          className="ms-list"
          id="ms-list"
          role="listbox"
          aria-label="Instruments"
          ref={list}
        >
          {rows.slice(0, limit).map((e, i) => {
            const v = lookup.get(e.symbol);
            return (
              <div key={e.symbol}>
                {raw ? (
                  i === 0 && (
                    <div className="ms-title">
                      Stocks &amp; indices · {rows.length}
                    </div>
                  )
                ) : i === recent.length ? (
                  <div className="ms-title">
                    <TrendingUp size={16} />
                    Market movers
                  </div>
                ) : i === 0 ? (
                  <div className="ms-title">
                    <History size={15} />
                    Recently viewed
                  </div>
                ) : null}
                <button
                  role="option"
                  id={"ms-hit-" + i}
                  aria-selected={selected === i}
                  className="ms-hit"
                  onClick={() => pick(e.symbol)}
                >
                  <StockIcon symbol={e.symbol} size={34} />
                  <span className="ms-label">
                    <b>{e.name}</b>
                    <small>
                      {e.symbol} · {v?.sector === "Index" ? "Index" : "NSE"}
                    </small>
                  </span>
                  {v && (
                    <span className="ms-price">
                      {money(v.price)}
                      <small className={v.pct >= 0 ? "pos" : "neg"}>
                        {signed(v.pct)}%
                      </small>
                    </span>
                  )}
                  {selected === i ? (
                    <CornerDownLeft size={15} />
                  ) : (
                    <ArrowUpRight size={16} />
                  )}
                </button>
              </div>
            );
          })}
          {rows.length > limit && (
            <button className="ms-more" onClick={() => expand(limit + 60)}>
              Show more matches
            </button>
          )}
          {!rows.length && (
            <div className="ms-empty">
              {live && !stockList.length
                ? "Loading NSE stocks…"
                : matches.length
                  ? "Choose a page above"
                  : "No matching stocks"}
              {exact && (
                <button onClick={() => pick(raw)}>
                  Look up {raw} on NSE ↗
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
