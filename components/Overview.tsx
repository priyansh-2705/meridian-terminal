"use client";
import IntradaySpark from "./IntradaySpark";
import StockIcon from "./StockIcon";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  ChartColumnIncreasing,
  ChevronRight,
  Layers3,
  Plus,
  Radio,
  RadioTower,
  TrendingUp,
} from "lucide-react";
import { useState } from "react";
import { clock, num, signed, type Quote, type Snapshot } from "../lib/types";
import { Modal } from "./Dialogs";
import MarketChart from "./MarketChart";
import { IndexIcon, SectorIcon, sectorRows } from "./visuals";

export function Headlines({ s, open }: { s: Snapshot; open: () => void }) {
  const equities = s.quotes.filter((q) => q.sector !== "Index"),
    sectors = sectorRows(s.quotes);
  if (!equities.length)
    return <div className="panel pad">Equity quotes unavailable</div>;
  const volume = equities
      .filter((q) => q.rvol != null)
      .sort((a, b) => b.rvol - a.rvol)[0],
    leader = [...equities].sort((a, b) => b.pct - a.pct)[0];
  const isLive = s.source.toLowerCase().includes("upstox");
  const feed = [
    {
      Icon: TrendingUp,
      cat: "SECTOR STRENGTH",
      color: "green",
      title: sectors[0].name + " leads sector performance",
      detail:
        signed(sectors[0].pct) + "% average move across sampled equities.",
    },
    {
      Icon: RadioTower,
      cat: "VOLUME WATCH",
      color: "violet",
      title: !volume
        ? "Relative volume unavailable"
        : volume.symbol + " leads relative volume",
      detail: !volume
        ? "Waiting for session volume and daily history."
        : num(volume.rvol, 1) +
          (isLive
            ? "× its trailing 20-day average."
            : "× its trailing 20-minute average."),
    },
    {
      Icon: Activity,
      cat: "PRICE ACTION",
      color: "blue",
      title: leader.symbol + " tops the gainers list",
      detail:
        signed(leader.pct) +
        (isLive
          ? "% from previous NSE close."
          : "% from the simulated prior close."),
    },
  ];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <Radio />
          Market pulse
        </h2>
        <button className="textbtn" onClick={open}>
          View feed <ArrowRight size={12} />
        </button>
      </div>
      <div className="feed">
        {feed.map(({ Icon, ...r }) => (
          <div className="feed-row" key={r.cat}>
            <span className={"feed-icon " + r.color}>
              <Icon size={15} />
            </span>
            <div>
              <small className={r.color}>{r.cat}</small>
              <strong>{r.title}</strong>
              <p>{r.detail}</p>
            </div>
            <time>{clock(s.asof)}</time>
          </div>
        ))}
      </div>
    </section>
  );
}
export default function Overview({
  s,
  selected,
  pick,
  palette,
  watchEdit,
  navigate,
  onSector,
}: {
  s: Snapshot;
  selected: Quote;
  pick: (symbol: string) => void;
  palette: () => void;
  watchEdit: () => void;
  navigate: (v: string) => void;
  onSector: (v: string) => void;
}) {
  const [compare, setCompare] = useState(false),
    [left, setLeft] = useState("NIFTY"),
    [right, setRight] = useState("BANKNIFTY");
  const [watchTab, setWatchTab] = useState("Watchlist");
  const sector = sectorRows(s.quotes),
    eq = s.quotes.filter((q) => q.sector !== "Index");
  const watch =
    watchTab === "Watchlist"
      ? s.watchlist.flatMap((k) => s.quotes.filter((q) => q.symbol === k))
      : [...eq]
          .sort((a, b) =>
            watchTab === "Gainers" ? b.pct - a.pct : a.pct - b.pct,
          )
          .filter((q) => (watchTab === "Gainers" ? q.pct > 0 : q.pct < 0))
          .slice(0, 7);
  const adv = eq.filter((q) => q.pct > 0).length,
    dec = eq.filter((q) => q.pct < 0).length;
  return (
    <>
      <div className="index-grid">
        {s.quotes
          .filter((q) => q.sector === "Index")
          .map((q, i) => (
            <button
              key={q.symbol}
              onClick={() => pick(q.symbol)}
              className="index-card"
              title={
                q.source +
                " · " +
                (q.asof ? clock(q.asof) + " IST" : "—") +
                " · " +
                q.freshness
              }
            >
              <div className="index-label">
                <IndexIcon i={i} />
                <span>{q.name}</span>
                <ChevronRight size={13} className="idx-arrow" />
              </div>
              <div className="ticker-num">
                {q.source === "Upstox V3" && <small className="pos">● </small>}
                {num(q.price)}
              </div>
              <div className={"index-change " + (q.pct >= 0 ? "pos" : "neg")}>
                {q.pct >= 0 ? (
                  <ArrowUpRight size={13} />
                ) : (
                  <ArrowDownRight size={13} />
                )}{" "}
                {signed(q.pct)}%
              </div>
              <div className="index-spark">
                <IntradaySpark symbol={q.symbol} quote={q} fill />
              </div>
            </button>
          ))}
      </div>
      <div className="desk-grid">
        <MarketChart
          key={selected.symbol}
          quote={selected}
          cursor={s.cursor}
          select={palette}
          orders={s.source.includes("Upstox") ? undefined : s.orders}
          stop={
            s.source.includes("Upstox")
              ? undefined
              : s.portfolio.positions.find((p) => p.symbol === selected.symbol)
                  ?.stop
          }
          onCompare={() => {
            setLeft(selected.symbol);
            setRight(
              s.quotes.find(
                (x) =>
                  x.symbol ===
                  (selected.symbol === "BANKNIFTY" ? "NIFTY" : "BANKNIFTY"),
              )?.symbol ||
                s.quotes.find((x) => x.symbol !== selected.symbol)?.symbol ||
                selected.symbol,
            );
            setCompare(true);
          }}
        />
        <section className="panel watch-panel">
          <div className="panel-head">
            <h2>
              <Bookmark />
              Watchlist <span className="count">{s.watchlist.length}</span>
            </h2>
            <button
              className="iconbtn bordered"
              title="Manage watchlist"
              onClick={watchEdit}
            >
              <Plus />
            </button>
          </div>
          <div className="tabs">
            {["Watchlist", "Gainers", "Losers"].map((x) => (
              <button
                key={x}
                className={x === watchTab ? "active" : ""}
                onClick={() => setWatchTab(x)}
              >
                {x}
              </button>
            ))}
          </div>
          <div className="watch-table">
            <div className="watch-labels">
              <span>INSTRUMENT</span>
              <span>PRICE</span>
              <span>CHG %</span>
            </div>
            {watch.map((q, i) => (
              <button
                className="watch-row"
                key={q.symbol}
                onClick={() => pick(q.symbol)}
                title={
                  q.source +
                  " · " +
                  (q.asof ? clock(q.asof) + " IST" : "—") +
                  " · " +
                  q.freshness
                }
              >
                <span className="watch-name">
                  <StockIcon symbol={q.symbol} size={30}/>
                  <span>
                    <b>{q.symbol}</b>
                    <small>
                      {q.source.includes("Upstox") ? q.freshness : q.name}
                    </small>
                  </span>
                </span>
                <span className="mono">
                  {q.source === "Upstox V3" && (
                    <small className="pos">● </small>
                  )}
                  {num(q.price)}
                </span>
                <span className={"pct-pill " + (q.pct >= 0 ? "gain" : "loss")}>
                  {signed(q.pct)}%
                </span>
              </button>
            ))}
            {!watch.length && (
              <p className="empty">
                Add an instrument to start your watchlist.
              </p>
            )}
          </div>
          <button
            className="panel-link"
            onClick={() => navigate("Stock scanner")}
          >
            Open stock scanner <ArrowRight size={13} />
          </button>
        </section>
      </div>
      <div className="desk-grid lower-grid">
        {s.layout.sectors && (
          <section className="panel heat-panel">
            <div className="panel-head">
              <h2>
                <Layers3 />
                Sector heatmap
              </h2>
              <span className="quiet-tag">Session %</span>
            </div>
            <div className="heatmap">
              {[
                "Banking",
                "Energy",
                "Automobile",
                "Technology",
                "Healthcare",
                "Metals",
                "Consumer",
                "Industrials",
              ].map((name, i) => {
                const v = sector.find((x) => x.name === name);
                if (!v) return null;
                return (
                  <button
                    key={name}
                    className={
                      "tile tile" + i + " " + (v.pct < 0 ? "down" : "up")
                    }
                    onClick={() => onSector(name)}
                    style={{
                      backgroundColor:
                        v.pct < 0
                          ? `hsl(350 35% ${21 + Math.min(Math.abs(v.pct) * 7, 13)}%)`
                          : `hsl(157 47% ${16 + Math.min(v.pct * 7, 16)}%)`,
                    }}
                  >
                    <SectorIcon name={name} />
                    <strong>{name}</strong>
                    <span>{signed(v.pct)}%</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
        {s.layout.feed && (
          <Headlines s={s} open={() => navigate("News intelligence")} />
        )}
      </div>
      {compare && (
        <Modal title="Compare instruments" close={() => setCompare(false)}>
          <div className="compare-view">
            {[left, right].map((k, i) => (
              <div key={i}>
                <select
                  aria-label={"Comparison instrument " + (i + 1)}
                  id={"compare-" + i}
                  value={k}
                  onChange={(e) =>
                    (i === 0 ? setLeft : setRight)(e.target.value)
                  }
                >
                  {s.quotes.map((q) => (
                    <option key={q.symbol}>{q.symbol}</option>
                  ))}
                </select>
                {s.quotes.some((x) => x.symbol === k) ? (
                  <MarketChart
                    key={k}
                    quote={s.quotes.find((q) => q.symbol === k)!}
                    cursor={s.cursor}
                    select={() =>
                      document.getElementById("compare-" + i)?.focus()
                    }
                    sync
                    orders={s.source.includes("Upstox") ? undefined : s.orders}
                  />
                ) : (
                  <p className="error">{k} quote unavailable</p>
                )}
              </div>
            ))}
          </div>
        </Modal>
      )}
      <div className="breadth">
        <ChartColumnIncreasing size={16} />
        <strong>
          {s.source.includes("Upstox") ? "Dashboard breadth" : "Market breadth"}
        </strong>
        <span className="pos">{adv} advancing</span>
        <div className="breadth-bar">
          <b style={{ width: (adv / (eq.length || 1)) * 100 + "%" }} />
        </div>
        <span className="neg">{dec} declining</span>
        <span className="muted">{eq.length - adv - dec} flat</span>
      </div>
    </>
  );
}
