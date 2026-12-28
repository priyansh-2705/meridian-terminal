"use client";
import StockIcon from "./StockIcon";

import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
} from "lightweight-charts";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  ChartCandlestick,
  Layers3,
  RefreshCw,
  Search,
  TrendingUp,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, money, num, signed } from "../lib/types";
import { IndexIcon } from "./visuals";
import "./nse.css";

type Stamp = {
  source: string;
  asof: string | null;
  freshness: "Delayed" | "End of day" | "Unknown";
  warning?: string;
};
type Stock = {
  symbol: string;
  series: string;
  price: number;
  pct: number | null;
};
type Equity = Stock & {
  asof: string | null;
  volume: number | null;
  previous: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
};
type Index = {
  name: string;
  group: string;
  price: number;
  pct: number | null;
  change: number | null;
};
type Indices = Stamp & { indices: Index[] };
type Breadth = Stamp & {
  advances: number;
  declines: number;
  unchanged: number;
};
type Movers = Record<"gainers" | "losers", Stamp & { stocks: Stock[] }>;
type Daily = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};
type History = Stamp & {
  bars: Daily[];
  symbol: string;
  actions: { date: string; purpose: string }[];
  actionError: string | null;
  largeMoves: string[];
};

type RequestState<T> = {
  path: string;
  data?: T;
  error?: string;
  loading: boolean;
};
function useNse<T>(path: string, refresh: number) {
  const [state, setState] = useState<RequestState<T>>({ path, loading: true });
  useEffect(() => {
    let active = true;
    setState((old) => ({
      path,
      loading: true,
      data: old.path === path ? old.data : undefined,
    }));
    api<T>("nse/" + path)
      .then((data) => {
        if (active) setState({ path, data, loading: false });
      })
      .catch((error) => {
        if (active) setState({ path, error: error.message, loading: false });
      });
    return () => {
      active = false;
    };
  }, [path, refresh]);
  return state.path === path
    ? state
    : ({ path, loading: true } as RequestState<T>);
}

const ist = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});
const day = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "Asia/Kolkata",
});
function timeLabel(value: string | null) {
  if (!value) return "Time unavailable";
  return value.length === 10
    ? day.format(new Date(value))
    : ist.format(new Date(value)) + " IST";
}
function Source({ stamp, label }: { stamp: Stamp; label?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (stamp.freshness !== "Delayed") return;
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [stamp.freshness]);
  let status: string = stamp.freshness;
  if (stamp.asof && stamp.freshness === "Delayed") {
    const age = now - Date.parse(stamp.asof);
    const time = stamp.asof.slice(11, 16);
    if (age < -60000) status = "Check clock";
    else if (time < "09:15" || time > "15:30" || age > 600000)
      status = "Last published";
  }
  return (
    <div className="nse-source">
      <span>
        {stamp.source} · {status}
      </span>
      <span>
        {label && label + " · "}
        {timeLabel(stamp.asof)}
      </span>
      {stamp.warning && <p>{stamp.warning}</p>}
    </div>
  );
}
function Empty({ error }: { error?: string }) {
  return error ? (
    <p role="alert" className="error">
      {error}
    </p>
  ) : (
    <p className="empty" role="status">
      Loading NSE data…
    </p>
  );
}
function Change({ value }: { value: number | null }) {
  if (value === null) return <>—</>;
  return (
    <span
      className={"mono " + (value > 0 ? "pos" : value < 0 ? "neg" : "muted")}
    >
      {signed(value)}%
    </span>
  );
}
function Panel({
  title,
  icon,
  extra,
  children,
}: {
  title: string;
  icon: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          {icon}
          {title}
        </h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function IndexStrip({ data }: { data: Indices }) {
  const selected = ["NIFTY 50", "NIFTY BANK", "NIFTY IT", "INDIA VIX"];
  return (
    <div>
      <div className="index-grid">
        {selected.map((name, i) => {
          const idx = data.indices.find((row) => row.name === name);
          return (
            <div className="index-card" key={name}>
              <div className="index-label">
                <IndexIcon i={i} />
                {name}
              </div>
              <div className="ticker-num">{idx ? num(idx.price) : "—"}</div>
              {idx && (
                <div className="index-change">
                  {idx.pct !== null &&
                    (idx.pct >= 0 ? (
                      <ArrowUpRight size={14} className="pos" />
                    ) : (
                      <ArrowDownRight size={14} className="neg" />
                    ))}
                  <Change value={idx.pct} />
                  {idx.change !== null && (
                    <span className="muted">{signed(idx.change)} pts</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <Source stamp={data} />
    </div>
  );
}

function DailyChart({ history }: { history: History }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Daily | null>(null);
  const bar = hover || history.bars.at(-1)!;
  useEffect(() => {
    if (!ref.current) return;
    setHover(null);
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#121619" },
        textColor: "#9daba9",
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "#252c30", style: LineStyle.Dashed },
        horzLines: { color: "#252c30", style: LineStyle.Dashed },
      },
      timeScale: {
        borderVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.13, bottom: 0.24 },
      },
    });
    const price = chart.addSeries(CandlestickSeries, {
      upColor: "#53d5a1",
      downColor: "#e87780",
      wickUpColor: "#61d8a8",
      wickDownColor: "#e57882",
      borderVisible: false,
    });
    price.setData(history.bars.map((bar) => ({ ...bar })));
    const volume = chart.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volume
      .priceScale()
      .applyOptions({ scaleMargins: { top: 0.83, bottom: 0 } });
    volume.setData(
      history.bars.flatMap((b) =>
        b.volume === null
          ? []
          : [
              {
                time: b.time,
                value: b.volume,
                color: b.close >= b.open ? "#285747" : "#623b43",
              },
            ],
      ),
    );
    const actions = new Set(history.actions.map((a) => a.date));
    createSeriesMarkers(
      price,
      history.bars
        .filter((b) => actions.has(b.time))
        .map((b) => ({
          time: b.time,
          position: "aboveBar",
          shape: "circle",
          color: "#e3b66f",
          text: "Ex",
        })),
    );
    chart.subscribeCrosshairMove((p) => {
      setHover(p.logical == null ? null : (history.bars[p.logical] ?? null));
    });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [history]);
  return (
    <>
      <div className="nse-ohlc mono">
        <span>{timeLabel(bar.time)}</span>
        {(["open", "high", "low", "close"] as const).map((k) => (
          <span key={k}>
            {k[0].toUpperCase()} <b>{num(bar[k])}</b>
          </span>
        ))}
        {bar.volume !== null && (
          <span>
            Vol <b>{num(bar.volume, 0)}</b>
          </span>
        )}
      </div>
      <div className="nse-canvas" ref={ref} />
      <Source stamp={history} label="Unadjusted" />
      {history.actionError && (
        <p className="nse-warning">{history.actionError}</p>
      )}
      {history.largeMoves.map((move) => (
        <p key={move} className="nse-warning">
          Close fell over 20% on {timeLabel(move)} ·{" "}
          {history.actions
            .filter((a) => a.date === move)
            .map((a) => a.purpose)
            .join(", ") || "No matching action verified"}
        </p>
      ))}
    </>
  );
}

function EquityChart({
  symbol,
  refresh,
  star,
  toggle,
}: {
  symbol: string;
  refresh: number;
  star: boolean;
  toggle: () => void;
}) {
  const [months, setMonths] = useState(3);
  const ticker = encodeURIComponent(symbol);
  const quote = useNse<Equity & Stamp>("stock?symbol=" + ticker, refresh);
  const history = useNse<History>(
    "history?symbol=" + ticker + "&months=" + months,
    refresh,
  );
  const q = quote.data;
  return (
    <div className="nse-equity">
      <Panel
        title={symbol}
        icon={<ChartCandlestick />}
        extra={
          <div className="head-actions">
            <a
              className="secondary compact"
              href={"#swing-research?symbol=" + ticker}
            >
              Analyse swing
            </a>
            <button
              className={"iconbtn " + (star ? "pos" : "")}
              aria-label={
                star ? "Remove from NSE watchlist" : "Save to NSE watchlist"
              }
              aria-pressed={star}
              onClick={toggle}
            >
              <Bookmark fill={star ? "currentColor" : "none"} />
            </button>
          </div>
        }
      >
        {q ? (
          <div className="nse-quote">
            <div className="chart-quote">
              <strong>{money(q.price)}</strong>
              <Change value={q.pct} />
              <span className="tag">{q.series}</span>
            </div>
            <div className="nse-stats">
              {(
                [
                  ["Open", q.open],
                  ["High", q.high],
                  ["Low", q.low],
                  ["Prev close", q.previous],
                  ["Volume", q.volume],
                ] as const
              ).map(([label, v]) => (
                <span key={label}>
                  {label}
                  <b>{v === null ? "—" : num(v, label === "Volume" ? 0 : 2)}</b>
                </span>
              ))}
            </div>
            <Source stamp={q} />
          </div>
        ) : (
          <Empty error={quote.error} />
        )}
        <div className="chart-tools">
          <b>Daily candles</b>
          <div className="segments">
            {[1, 2, 3].map((m) => (
              <button
                key={m}
                className={months === m ? "selected" : ""}
                onClick={() => setMonths(m)}
              >
                {m}M
              </button>
            ))}
          </div>
        </div>
        {history.data ? (
          <DailyChart history={history.data} />
        ) : (
          <Empty error={history.error} />
        )}
      </Panel>
      {history.data && (
        <Panel
          title="Corporate actions"
          icon={<CalendarDays />}
          extra={<span className="quiet-tag">Ex-date</span>}
        >
          {history.data.actions.length ? (
            <div className="nse-actions">
              {history.data.actions.map((a, i) => (
                <div key={i}>
                  <time>{timeLabel(a.date)}</time>
                  <span>{a.purpose}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty">
              {history.data.actionError || "No corporate actions returned."}
            </p>
          )}
          <div className="nse-source">NSE Bhavcopy MCP · Published events</div>
        </Panel>
      )}
    </div>
  );
}

function MoversList({
  refresh,
  select,
}: {
  refresh: number;
  select: (symbol: string) => void;
}) {
  const [side, setSide] = useState<keyof Movers>("gainers");
  const { data, error } = useNse<Movers>("movers", refresh);
  const result = data?.[side];
  return (
    <Panel title="Market movers" icon={<TrendingUp />}>
      <div className="tabs">
        {(["gainers", "losers"] as const).map((k) => (
          <button
            key={k}
            className={k === side ? "active" : ""}
            onClick={() => setSide(k)}
          >
            {k === "gainers" ? "Gainers" : "Losers"}
          </button>
        ))}
      </div>
      {result ? (
        <>
          <div className="nse-movers">
            {result.stocks.map((q, i) => (
              <button key={q.symbol + i} onClick={() => select(q.symbol)}>
                <b><StockIcon symbol={q.symbol}/>{q.symbol}</b>
                <span className="mono">{num(q.price)}</span>
                <Change value={q.pct} />
              </button>
            ))}
            {!result.stocks.length && (
              <p className="empty">NSE reported no movers.</p>
            )}
          </div>
          <Source stamp={result} label="Feed update" />
        </>
      ) : (
        <Empty error={error} />
      )}
    </Panel>
  );
}

function MarketBreadth({ refresh }: { refresh: number }) {
  const { data: b, error } = useNse<Breadth>("breadth", refresh);
  const total = b ? b.advances + b.declines + b.unchanged : 1;
  return (
    <Panel title="Market breadth" icon={<Activity />}>
      {b ? (
        <>
          <div className="nse-breadth">
            <div className="nse-stats">
              <span>
                Advancing<b className="pos">{num(b.advances, 0)}</b>
              </span>
              <span>
                Flat<b>{num(b.unchanged, 0)}</b>
              </span>
              <span>
                Declining<b className="neg">{num(b.declines, 0)}</b>
              </span>
            </div>
            <div className="nse-ratio">
              <span style={{ width: (b.advances / total) * 100 + "%" }} />
              <span style={{ width: (b.declines / total) * 100 + "%" }} />
            </div>
          </div>
          <Source stamp={b} />
        </>
      ) : (
        <Empty error={error} />
      )}
    </Panel>
  );
}

function SectorTable({ data }: { data: Indices }) {
  const [group, setGroup] = useState("sectoral");
  const choices = [...new Set(data.indices.map((q) => q.group))];
  const current = choices.includes(group) ? group : choices[0];
  const rows = data.indices
    .filter((q) => q.group === current)
    .sort((a, b) => (b.pct ?? -Infinity) - (a.pct ?? -Infinity));
  return (
    <Panel
      title="Indices"
      icon={<Layers3 />}
      extra={
        <select
          aria-label="Index group"
          value={current}
          onChange={(e) => setGroup(e.target.value)}
        >
          {choices.map((k) => (
            <option key={k} value={k}>
              {k.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      }
    >
      <div className="nse-movers nse-indices">
        {rows.map((q) => (
          <div key={q.name}>
            <span>{q.name}</span>
            <span className="mono">{num(q.price)}</span>
            <Change value={q.pct} />
          </div>
        ))}
      </div>
      <Source stamp={data} />
    </Panel>
  );
}

function Scanner({
  refresh,
  select,
}: {
  refresh: number;
  select: (symbol: string) => void;
}) {
  const [prefix, setPrefix] = useState("");
  const [sort, setSort] = useState<"pct" | "price" | "volume">("volume");
  const [asc, setAsc] = useState(false);
  const [limit, setLimit] = useState(30);
  const { data, error } = useNse<Stamp & { stocks: Equity[]; capped: boolean }>(
    "equities?prefix=" + encodeURIComponent(prefix),
    refresh,
  );
  const stocks = [...(data?.stocks || [])].sort((a, b) => {
    const left = a[sort],
      right = b[sort];
    if (left === null || right === null)
      return Number(left === null) - Number(right === null);
    return (asc ? 1 : -1) * (left - right);
  });
  return (
    <section className="panel">
      <form
        className="filterbar"
        onSubmit={(e) => {
          e.preventDefault();
          setPrefix(
            String(new FormData(e.currentTarget).get("prefix"))
              .toUpperCase()
              .trim(),
          );
          setLimit(30);
        }}
      >
        <input
          name="prefix"
          aria-label="Symbol prefix"
          placeholder="Symbol prefix, e.g. INF"
          maxLength={30}
        />
        <button className="secondary">Filter equities</button>
        {data && (
          <span className="muted">
            {stocks.length} rows ·{" "}
            {data.capped
              ? "500-row cap reached, narrow the prefix"
              : "NSE cash market"}
          </span>
        )}
      </form>
      {data ? (
        <>
          <Source stamp={data} label="Feed update" />
          <div className="scroll-table">
            <table>
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Series</th>
                  {(["price", "pct", "volume"] as const).map((key) => (
                    <th key={key}>
                      <button
                        onClick={() => {
                          setSort(key);
                          setAsc(sort === key ? !asc : false);
                        }}
                      >
                        {key === "pct" ? "Change %" : key}{" "}
                        {sort === key ? (asc ? "↑" : "↓") : ""}
                      </button>
                    </th>
                  ))}
                  <th>Exchange time · IST</th>
                </tr>
              </thead>
              <tbody>
                {stocks.slice(0, limit).map((q, i) => (
                  <tr key={q.symbol + i}>
                    <td>
                      <button
                        className="symbol-btn"
                        onClick={() => select(q.symbol)}
                      >
                        <StockIcon symbol={q.symbol}/>{q.symbol}
                      </button>
                    </td>
                    <td>{q.series}</td>
                    <td>{money(q.price)}</td>
                    <td>
                      <Change value={q.pct} />
                    </td>
                    <td>{q.volume === null ? "—" : num(q.volume, 0)}</td>
                    <td>{timeLabel(q.asof)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!stocks.length && (
            <p className="empty">No equity matches this prefix.</p>
          )}
          {stocks.length > limit && (
            <button className="panel-link" onClick={() => setLimit(limit + 50)}>
              Show more
            </button>
          )}
        </>
      ) : (
        <Empty error={error} />
      )}
    </section>
  );
}

const validSymbol = /^[A-Z0-9][A-Z0-9&.-]{0,29}$/;
const watchKey = "meridian.nse.watchlist";
export default function NseMarket({ initial = "" }: { initial?: string }) {
  const [symbol, setSymbol] = useState(initial || "RELIANCE");
  const [scan, setScan] = useState(false);
  const [version, setVersion] = useState(0);
  const [watch, setWatch] = useState<string[]>([]);
  const [auto, setAuto] = useState(false);
  const [error, setError] = useState("");
  const indices = useNse<Indices>("indices", version);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(watchKey) || "[]");
      if (Array.isArray(saved))
        setWatch(
          saved.filter((k) => typeof k === "string" && validSymbol.test(k)),
        );
    } catch {
      setError("NSE watchlist could not be loaded.");
    }
  }, []);
  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setVersion((v) => v + 1);
    }, 61000);
    return () => clearInterval(timer);
  }, [auto]);
  function select(value: string) {
    const key = value.trim().toUpperCase();
    if (!validSymbol.test(key)) {
      setError("Enter an NSE cash symbol such as RELIANCE or M&M.");
      return;
    }
    setError("");
    setSymbol(key);
    setScan(false);
    document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" });
  }
  function toggle() {
    const updated = watch.includes(symbol)
      ? watch.filter((k) => k !== symbol)
      : [...watch, symbol];
    setWatch(updated);
    try {
      localStorage.setItem(watchKey, JSON.stringify(updated));
    } catch {
      setError("Watchlist available for this session only.");
    }
  }
  return (
    <div className="nse-page">
      <div className="nse-toolbar">
        <a className="primary" href="#daily-plans">
          Daily plans
        </a>
        <form
          className="searchbox"
          onSubmit={(e) => {
            e.preventDefault();
            select(String(new FormData(e.currentTarget).get("symbol")));
            e.currentTarget.reset();
          }}
        >
          <Search size={15} />
          <input
            name="symbol"
            required
            aria-label="NSE symbol"
            placeholder="Enter NSE symbol"
            maxLength={30}
          />
          <button className="textbtn">Look up</button>
        </form>
        <div className="segments">
          <button
            className={!scan ? "selected" : ""}
            onClick={() => setScan(false)}
          >
            Overview
          </button>
          <button
            className={scan ? "selected" : ""}
            onClick={() => setScan(true)}
          >
            Equities
          </button>
          <a className="secondary compact" href="#swing-research">
            Swing research
          </a>
        </div>
        <label className="checkrow">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => setAuto(e.target.checked)}
          />
          Auto · 1 min
        </label>
        <button
          className="secondary"
          onClick={() => setVersion((v) => v + 1)}
          disabled={indices.loading}
        >
          <RefreshCw
            size={13}
            className={indices.loading ? "animate-spin" : ""}
          />
          Refresh
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {watch.length > 0 && (
        <div className="nse-saved">
          <Bookmark size={13} />
          {watch.map((k) => (
            <button
              className="secondary compact"
              key={k}
              onClick={() => select(k)}
            >
              {k}
            </button>
          ))}
        </div>
      )}
      {indices.data ? (
        <IndexStrip data={indices.data} />
      ) : (
        <Empty error={indices.error} />
      )}
      {scan ? (
        <Scanner select={select} refresh={version} />
      ) : (
        <div className="desk-grid">
          <EquityChart
            symbol={symbol}
            refresh={version}
            star={watch.includes(symbol)}
            toggle={toggle}
          />
          <div className="stack">
            <MoversList refresh={version} select={select} />
            <MarketBreadth refresh={version} />
            {indices.data && <SectorTable data={indices.data} />}
          </div>
        </div>
      )}
      <footer>
        <span>
          <a
            href="https://www.nseindia.in/nse-mcp"
            target="_blank"
            rel="noreferrer"
          >
            NSE MCP
          </a>{" "}
          · Informational use only
        </span>
        <span>
          Charts by{" "}
          <a
            href="https://www.tradingview.com/"
            target="_blank"
            rel="noreferrer"
          >
            TradingView
          </a>
        </span>
      </footer>
    </div>
  );
}
