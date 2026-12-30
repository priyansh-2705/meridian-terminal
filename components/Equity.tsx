"use client";
import { useState, useEffect, useMemo } from "react";
import {
  Bookmark,
  ArrowUpRight,
  ChartNoAxesCombined,
  RefreshCw,
  Layers,
} from "lucide-react";
import { instrument, chartUrl, loadMarket, cached } from "../lib/marketCache";
import { TickPrice } from "./TickPrice";
import { PaperActions } from "./Manual";
import StockIcon from "./StockIcon";
import { PricePlot, type Levels, type Candle } from "./PricePlot";
import { intradaySettings } from "./MarketPlans";
import { swingSettings } from "./SwingPlans";
import { latest, usePrices } from "../lib/livePrices";
import { money, num, signed, type Action, type Snapshot } from "../lib/types";

type Link = { title: string; date?: string; url: string };
type Period = {
  date: string;
  revenue: number | null;
  profit: number | null;
  eps: number | null;
};
type Profile = {
  name: string;
  source: string;
  basis: string;
  ratios: Record<string, string>;
  filings: Link[];
  quarters: Period[];
  yearly: Period[];
};
type Quote = {
  floor?: number;
  ceiling?: number;
  average?: number;
  status: string;
  price: number;
  trade: string;
  instrumentKey: string;
  close: number;
  open: number;
  high: number;
  low: number;
  volume: number;
};
type Plan = Levels & {
  quantity: number;
  value: number;
  side: string;
  gain: number;
  loss: number;
  targetBasis?: string;
};
type Idea = {
  symbol: string;
  plan?: Plan;
  reason?: string;
  score: number;
  qualityScore?: number;
  conviction?: string;
  warnings?: string[];
  evidence?: string[];
  metrics?: Record<string, number> & { asof: string };
  label?: string;
};
type Paper = {
  cash: number;
  startingCapital: number;
  openPositions: {
    symbol: string;
    qty: number;
    entry: number;
    target: number;
    stop: number;
  }[];
};
const base = "/api/upstox/";
function useData<T>(url: string, body?: string, interval = 0, revision = 0) {
  const key = url + "|" + body;
  const [state, set] = useState<{
    key: string;
    data?: T;
    error?: string;
    at?: number;
  }>({ key: "" });
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const share =
      !body &&
      (url.startsWith("/api/equity?") || url.startsWith(base + "quote?"));
    let forced = revision > 0;
    async function run() {
      if (document.hidden && interval) {
        timer = setTimeout(run, 5000);
        return;
      }
      try {
        let json;
        if (share) {
          json = await loadMarket<T>(url, forced);
          forced = false;
        } else {
          const res = await fetch(url, {
            signal: controller.signal,
            cache: "no-store",
            ...(body
              ? {
                  method: "POST",
                  body,
                  headers: { "Content-Type": "application/json" },
                }
              : {}),
          });
          json = await res.json();
          if (!res.ok)
            throw Error(
              typeof json.detail === "string"
                ? json.detail
                : "Data unavailable",
            );
        }
        if (!controller.signal.aborted)
          set({ key, data: json, at: Date.now() });
      } catch (e) {
        if (!controller.signal.aborted)
          set({ key, error: (e as Error).message });
      }
      if (interval && !controller.signal.aborted)
        timer = setTimeout(run, interval);
    }
    run();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, key, body, interval, revision]);
  return state.key === key
    ? state
    : { key, data: cached<T>(url), error: undefined, at: undefined };
}
const rupee = (n?: number | null) =>
  n != null && Number.isFinite(n) ? money(n) : "—";
const stamp = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }) + " IST";
function Stats({
  items,
}: {
  items: Record<string, string | number | undefined | null>;
}) {
  return (
    <div className="eq-stats">
      {Object.entries(items).map(([k, v]) => (
        <div key={k}>
          <small>{k}</small>
          <strong>{v ?? "—"}</strong>
        </div>
      ))}
    </div>
  );
}
function Band({
  name,
  lo,
  hi,
  price,
}: {
  name: string;
  lo?: number;
  hi?: number;
  price?: number;
}) {
  if (!lo || !hi) return null;
  return (
    <div className="eq-band">
      <div>
        <span>
          <small>{name} low</small>
          {money(lo)}
        </span>
        <span>
          <small>{name} high</small>
          {money(hi)}
        </span>
      </div>
      <div>
        {price != null && (
          <i
            style={{
              left:
                (hi === lo
                  ? 50
                  : Math.min(
                      100,
                      Math.max(0, ((price - lo) * 100) / (hi - lo)),
                    )) + "%",
            }}
          />
        )}
      </div>
    </div>
  );
}
function Financials({ info }: { info: Profile }) {
  const [annual, set] = useState(false);
  const rows = annual ? info.yearly : info.quarters;
  const max = Math.max(
    1,
    ...rows.flatMap((r) => [Math.abs(r.revenue ?? 0), Math.abs(r.profit ?? 0)]),
  );
  return (
    <>
      <h2>Fundamentals</h2>
      <Stats items={info.ratios} />
      <h2>Financial performance</h2>
      <div className="eq-tabs">
        {["Quarterly", "Yearly"].map((x, i) => (
          <button
            key={x}
            aria-pressed={annual === !!i}
            onClick={() => set(!!i)}
          >
            {x}
          </button>
        ))}
      </div>
      <p>{info.basis} · ₹ crore except EPS</p>
      {rows.length ? (
        <div className="eq-reports">
          <div>
            <span>Period</span>
            <span>Revenue</span>
            <span>Net profit</span>
            <span>EPS (₹)</span>
          </div>
          {rows
            .slice()
            .reverse()
            .map((r) => (
              <div key={r.date}>
                <span>{r.date}</span>
                {[r.revenue, r.profit, r.eps].map((v, i) => (
                  <span key={i}>
                    {v === null ? "—" : num(v, i === 2 ? 2 : 0)}
                    {i < 2 && v !== null && (
                      <i
                        style={{
                          width: (Math.abs(v) * 100) / max + "%",
                          background:
                            v < 0
                              ? "var(--red)"
                              : i
                                ? "var(--mint)"
                                : "#7395dc",
                        }}
                      />
                    )}
                  </span>
                ))}
              </div>
            ))}
        </div>
      ) : (
        <p>No financial statements available for this period.</p>
      )}
      <p>
        <a href={info.source} target="_blank" rel="noreferrer">
          View full company report on Screener ↗
        </a>{" "}
        · Figures may lag recent filings.
      </p>
    </>
  );
}
function Links({ rows, empty }: { rows?: Link[]; empty: string }) {
  return rows?.length ? (
    <>
      {rows.map((x, i) => (
        <a
          key={i}
          className="eq-story"
          href={x.url}
          target="_blank"
          rel="noreferrer"
        >
          <span>
            <small>
              {x.date
                ? new Date(x.date).toLocaleDateString("en-GB", {
                    dateStyle: "medium",
                  })
                : "Announcement"}
            </small>
            {x.title}
          </span>
          <ArrowUpRight size={18} />
        </a>
      ))}
    </>
  ) : (
    <p>{empty}</p>
  );
}
function series(
  history: Candle[],
  range: string,
  ms: number,
  price?: number,
  open?: number,
  high?: number,
  low?: number,
) {
  if (!history.length) return [];
  const bars = history.slice();
  if (range === "All") return bars;
  const last = bars[bars.length - 1],
    t = new Date((ms || 0) + 19800000).toISOString(),
    day = t.slice(0, 10);
  if (range === "1D" || range === "1W") {
    if (
      price &&
      t.slice(11, 16) >= "09:15" &&
      t.slice(11, 16) < "15:30" &&
      t >= last.time
    ) {
      const minute =
        t.slice(0, 15) +
        (range === "1D" ? t[15] : Number(t[15]) >= 5 ? "5" : "0") +
        ":00";
      if (minute === last.time)
        bars[bars.length - 1] = {
          ...last,
          close: price,
          high: Math.max(price, last.high),
          low: Math.min(price, last.low),
        };
      else if (minute > last.time) {
        if (range === "1D" && day !== last.time.slice(0, 10)) bars.length = 0;
        bars.push({
          time: minute,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 0,
        });
      }
    }
    return bars;
  }
  if (price && open && high && low && day > last.time.slice(0, 10))
    bars.push({
      time: day + "T00:00:00",
      open,
      high: Math.max(high, price),
      low: Math.min(low, price),
      close: price,
      volume: 0,
    });
  const since = new Date(bars[bars.length - 1].time + "Z");
  since.setUTCMonth(
    since.getUTCMonth() - Number(range[0]) * (range.endsWith("Y") ? 12 : 1),
  );
  return bars.filter((x) => x.time >= since.toISOString().slice(0, 10));
}

export default function Equity({
  symbol,
  s,
  action,
  dayMode,
}: {
  symbol: string;
  s?: Snapshot | null;
  action: Action;
  dayMode: boolean;
}) {
  const [tab, setTab] = useState("Overview"),
    [range, choose] = useState("1D"),
    [day, setDay] = useState(dayMode),
    [overlay, show] = useState(false),
    [rev, refresh] = useState(0);
  const [saved, save] = useState(false);
  useEffect(() => {
    try {
      save(
        JSON.parse(
          localStorage.getItem("meridian.stockStars") || "[]",
        ).includes(symbol),
      );
    } catch {}
  }, [symbol]);
  const item = s?.quotes.find((x) => x.symbol === symbol);
  const starred = item ? s?.watchlist.includes(symbol) : saved;
  function bookmark() {
    if (item && s) {
      void action(
        "watchlist",
        {
          symbols: starred
            ? s.watchlist.filter((k) => k !== symbol)
            : [...s.watchlist, symbol],
        },
        "Watchlist updated",
      );
      return;
    }
    const key = "meridian.stockStars",
      list: string[] = JSON.parse(localStorage.getItem(key) || "[]");
    localStorage.setItem(
      key,
      JSON.stringify(
        saved ? list.filter((k) => k !== symbol) : [...list, symbol],
      ),
    );
    save(!saved);
  }
  const code = encodeURIComponent(symbol),
    url = "/api/equity?symbol=" + code + "&part=";
  const feed = usePrices(),
    session = feed.state === "Streaming";
  const quote = useData<Quote>(
      base + "quote?symbol=" + code,
      undefined,
      session ? 60000 : 180000,
      rev,
    ),
    q = quote.data;
  const board = q,
    src = q;
  const baseTime = Date.parse(q?.trade || "") || 0;
  const tick = latest(feed, symbol, baseTime / 1000);
  const ms = tick ? tick.trade * 1000 : baseTime;
  const price = tick?.price ?? q?.price;
  const prev = tick?.previous || q?.close;
  const delta = price && prev ? price - prev : undefined;
  const hi = src?.high ? Math.max(src.high, price || 0) : undefined,
    lo = src?.low ? Math.min(src.low, price || Infinity) : undefined;
  const profile = useData<Profile>(url + "profile"),
    info = profile.data;
  const news = useData<Link[]>(tab === "News" ? url + "news" : "");
  const key = q?.instrumentKey || instrument(symbol);
  const chart = (period: string) => (key ? chartUrl(symbol, key, period) : "");
  const daily = useData<Candle[]>(chart("daily"), undefined, 3600000, rev);
  const short = ["1D", "1W", "All"].includes(range);
  const period = useData<Candle[]>(
    short ? chart(range) : "",
    undefined,
    range === "All" ? 0 : 30000,
    rev,
  );
  const data = short ? period : daily;
  const bars = useMemo(
    () => series(data.data || [], range, ms, price, src?.open, hi, lo),
    [data.data, range, ms, price, src?.open, hi, lo],
  );
  const year = useMemo(
    () =>
      series(daily.data || [], "1Y", ms, price, src?.open, hi, lo).filter(
        (b) =>
          b.time.slice(0, 10) >=
          new Date((ms || Date.now()) + 19800000 - 363 * 86400000)
            .toISOString()
            .slice(0, 10),
      ),
    [daily.data, ms, price, src?.open, hi, lo],
  );
  const paper = useData<Paper>(base + "paper-forward", undefined, 30000, rev);
  const balance = paper.data,
    held = balance?.openPositions.find((p) => p.symbol === symbol);
  const swing = swingSettings(),
    intra = intradaySettings();
  const capital = Math.floor(
    Math.min(balance?.cash ?? 0, day ? intra.capital : swing.capital),
  );
  const swingCash = Math.floor(Math.min(balance?.cash ?? 0, swing.capital));
  const analysis = useData<Idea>(
    swingCash > 0 ? base + "swing-analyze" : "",
    JSON.stringify({ ...swing, symbol, capital: swingCash }),
    60000,
    rev,
  );
  const scan = useData<{ rows: Idea[]; mode: string; expired: boolean }>(
    day && capital > 0 ? base + "plans?symbol=" + code : "",
    JSON.stringify({
      capital,
      risk: intra.risk,
      cost: intra.cost,
      allocation: intra.stocks ? 100 / intra.stocks : intra.allocation,
    }),
    15000,
    rev,
  );
  const row = day
      ? scan.data?.expired
        ? undefined
        : scan.data?.rows.find((x) => x.symbol === symbol)
      : analysis.data,
    plan = row?.plan,
    m = analysis.data?.metrics;
  const result = day ? scan : analysis,
    score = row?.qualityScore ?? row?.score;
  const preview =
    !tick ||
    tick.status !== "Recent" ||
    (day && (scan.data?.mode !== "intraday" || scan.data?.expired));
  const unavailable = profile.error
    ? "Company data unavailable for this symbol."
    : "Loading company data…";
  return (
    <div className="equity-view">
      <section className="eq-market">
        <div className="eq-heading">
          <StockIcon symbol={symbol} size={50} />
          <div>
            <small>{symbol} · NSE</small>
            <h1>{info?.name || item?.name || symbol}</h1>
          </div>
          <button
            aria-label={starred ? "Remove from watchlist" : "Add to watchlist"}
            aria-pressed={!!starred}
            onClick={bookmark}
          >
            <Bookmark size={19} fill={starred ? "currentColor" : "none"} />
          </button>
        </div>
        <div className="eq-price">
          <strong>
            {price ? (
              <TickPrice value={price} />
            ) : (
              <span className="skel price-skel">—</span>
            )}
          </strong>
          {delta != null && prev ? (
            <span className={delta >= 0 ? "pos" : "neg"}>
              {signed(delta)} ({signed((delta * 100) / prev)}%)
            </span>
          ) : null}
          <small>1D</small>
        </div>
        <small>
          {ms
            ? (tick?.status === "Recent"
                ? "Live"
                : tick?.status === "Stale"
                  ? "Stale"
                  : q?.status || "Snapshot") +
              " · " +
              stamp(ms)
            : quote.error || "Loading NSE quote…"}
        </small>
        <PricePlot
          {...{ bars, range, choose }}
          quote={range === "1D" ? price : undefined}
          reference={range === "1D" ? prev : undefined}
          levels={overlay && plan ? plan : undefined}
          loading={!data.data && !data.error && !quote.error}
        />
        <small>
          Upstox ·{" "}
          {range === "1D"
            ? "1 min"
            : range === "1W"
              ? "5 min"
              : range === "All"
                ? "Monthly from 2000 or listing"
                : "Daily"}
          {bars.length
            ? " · Last bar " +
              money(bars[bars.length - 1].close) +
              (range === "1D" && price !== bars.at(-1)?.close
                ? " · Quote and candle times differ"
                : "")
            : ""}
        </small>
      </section>
      <aside className="eq-side">
        <header>
          <ChartNoAxesCombined size={21} />
          Meridian analysis
          <button aria-label="Refresh stock" onClick={() => refresh(rev + 1)}>
            <RefreshCw size={16} />
          </button>
        </header>
        <div className="eq-tabs">
          {["Swing", "Intraday"].map((v, i) => (
            <button
              key={v}
              aria-pressed={day === !!i}
              onClick={() => {
                setDay(!!i);
                show(false);
              }}
            >
              {v}
            </button>
          ))}
        </div>
        <PaperActions key={symbol} symbol={symbol} day={day} price={price} plan={plan??undefined}/>
        <div className="eq-body">
          <small>
            {preview ? "Paper preview" : "Paper scenario"} ·{" "}
            {day ? "Same day" : row?.label || "Delivery"}
          </small>
          {held && (
            <p>
              Held in automatic test · {held.qty} shares at{" "}
              {money(held.entry)} · Stop {money(held.stop)} · Target{" "}
              {money(held.target)}
            </p>
          )}
          {row && (
            <div className="eq-score">
              <strong>
                {row.conviction
                  ? row.conviction + " conviction"
                  : "Setup score"}
              </strong>
              <span>
                {score != null ? num(score, 1) + " / 100" : "Unrated"}
              </span>
            </div>
          )}
          {plan ? (
            <>
              <Stats
                items={{
                  [plan.side === "sell" ? "Short entry" : "Long entry"]: money(
                    plan.entry,
                  ),
                  Shares: num(plan.quantity, 0),
                  Target: money(
                    plan.target,
                  ),
                  "Stop-loss": money(plan.stop),
                }}
              />
              {plan.targetBasis && <p>Target limited by {plan.targetBasis.toLowerCase()}</p>}
              <div className="eq-cost">
                <div>
                  Position value <b>{money(plan.value)}</b>
                </div>
                <div>
                  Est. loss at stop <b className="neg">{money(plan.loss)}</b>
                </div>
                <div>
                  Est. gain at target <b className="pos">{money(plan.gain)}</b>
                </div>
              </div>
              <button
                className="eq-levels"
                aria-pressed={overlay}
                onClick={() => show(!overlay)}
              >
                <Layers size={16} />
                {overlay ? "Hide levels" : "Show levels on chart"}
              </button>
            </>
          ) : (
            <p>
              {paper.error ||
                result.error ||
                (balance && capital < 1
                  ? "No free paper cash."
                  : (day && scan.data?.expired
                      ? "The last scan expired. Wait for a fresh session before assessing intraday entries."
                      : row?.reason) ||
                    (result.data
                      ? "No eligible setup for this stock."
                      : "Checking the setup…"))}
            </p>
          )}
          {overlay && plan?.pullbackLow && plan.pullbackHigh && (
            <small>
              Gold band · EMA zone {money(plan.pullbackLow)} –{" "}
              {money(plan.pullbackHigh)}
            </small>
          )}
          {row?.warnings?.length ? (
            <p className="eq-warning">{row.warnings.slice(0, 3).join(" · ")}</p>
          ) : null}
          {row?.evidence?.length ? (
            <p>{row.evidence.slice(0, 2).join(" · ")}</p>
          ) : null}
          <small>
            {balance
              ? "Sizing on " +
                money(capital) +
                " of " +
                money(balance.startingCapital) +
                " paper capital. "
              : ""}
            Scores are not probabilities. No order placed.
            {result.at ? " Updated " + stamp(result.at) : ""}
          </small>
        </div>
        <a className="eq-footer" href={"#market-check?symbol=" + code}>
          Verify NSE quote <ArrowUpRight size={16} />
        </a>
      </aside>
      <section className="eq-info">
        <div className="eq-tabs">
          {["Overview", "Technicals", "News", "Events"].map((k) => (
            <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
              {k}
            </button>
          ))}
        </div>
        {tab === "Overview" ? (
          <>
            <h2>Performance</h2>
            <Band name="Day" lo={lo} hi={hi} price={price} />
            {year.length > 0 && (
              <Band
                name={year.length < 230 ? "Available history" : "52-week"}
                lo={Math.min(...year.map((b) => b.low))}
                hi={Math.max(...year.map((b) => b.high))}
                price={price}
              />
            )}
            <Stats
              items={{
                Open: rupee(src?.open),
                "Previous close": rupee(prev),
                Volume: src?.volume != null ? num(src.volume, 0) : "—",
                "Lower circuit": rupee(board?.floor),
                "Upper circuit": rupee(board?.ceiling),
                VWAP: rupee(board?.average),
              }}
            />
            {info ? <Financials info={info} /> : <p>{unavailable}</p>}
          </>
        ) : tab === "Technicals" ? (
          <>
            <h2>Trend &amp; momentum</h2>
            {m ? (
              <>
                <p>Daily history through {m.asof}</p>
                <Stats
                  items={{
                    "EMA 20": rupee(m.ema20),
                    "EMA 50": rupee(m.ema50),
                    "EMA 200": rupee(m.ema200),
                    "RSI (14)": m.rsi14,
                    "ATR (14)": rupee(m.atr14),
                    "Relative volume": m.rvol20 != null ? m.rvol20 + "×" : "—",
                  }}
                />
                <Band
                  name="20-session"
                  lo={m.low20}
                  hi={m.high20}
                  price={price}
                />
                <Band
                  name="60-session"
                  lo={m.low60}
                  hi={m.high60}
                  price={price}
                />
                <h2>Swing observations</h2>
                {[
                  ...(analysis.data?.warnings || []),
                  ...(analysis.data?.evidence || []),
                ].map((x) => (
                  <p key={x}>{x}</p>
                ))}
              </>
            ) : (
              <p>{analysis.error || "Daily indicators unavailable."}</p>
            )}
          </>
        ) : tab === "News" ? (
          <>
            <h2>Recent headlines</h2>
            <p>
              Google News matches for {symbol} · Verify the company before
              relying on a headline.
            </p>
            <Links
              rows={news.data}
              empty={
                news.error ||
                (news.data ? "No matching headlines." : "Loading headlines…")
              }
            />
          </>
        ) : (
          <>
            <h2>Company announcements</h2>
            <p>Recent BSE filings via Screener</p>
            <Links
              rows={info?.filings}
              empty={info ? "No recent filings available." : unavailable}
            />
          </>
        )}
      </section>
    </div>
  );
}
