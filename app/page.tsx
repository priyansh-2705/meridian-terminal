"use client";
import {
  Activity,
  Bell,
  CalendarDays,
  ChartCandlestick,
  ChevronRight,
  ChevronsUpDown,
  Database,
  FlaskConical,
  Layers3,
  LayoutDashboard,
  ListChecks,
  Menu,
  Newspaper,
  PanelLeft,
  Pause,
  Play,
  Plus,
  Radio,
  ScanLine,
  Search,
  Settings2,
  ShieldCheck,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  Sunrise,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { InstrumentDialog, Modal, Ticket } from "../components/Dialogs";
import Explore, {Ticker, Watchlist} from "../components/Explore";
import StockSearch from "../components/StockSearch";
import {ManualPortfolio} from "../components/Manual";
import {PaperForwardCard} from "../components/QuantLab";
import planStyles from "../components/MarketPlans.module.css";
import Overview from "../components/Overview";
import NseMarket from "../components/NseMarket";
import SwingResearch from "../components/SwingResearch";
import MarketPlans from "../components/MarketPlans";
import SwingPlans from "../components/SwingPlans";
import MarketCheck from "../components/MarketCheck";
import DailyPlans from "../components/DailyPlans";
import { PreMarket } from "../components/PreMarket";
import { Scanner, Strategies } from "../components/Research";
import { Switch } from "../components/ui/switch";
import Health from "../components/Health";
import { Mark, Wordmark } from "../components/visuals";
import {
  AlertsView,
  Connections,
  Copilot,
  NewsView,
  PortfolioView,
  RiskView,
  Setups,
} from "../components/Workspace";
import Equity from "../components/Equity";
import { Prices, FeedLine, dashboard, usePriceFeed } from "../lib/livePrices";
import { subscribe } from "../lib/stream";
import { api, clock, type Action, type Snapshot } from "../lib/types";

const groups = [
  {
    label: "MARKETS",
    items: [
      ["Market overview", LayoutDashboard],
      ["Stock scanner", ScanLine],
      ["Opportunities", Zap],
      ["Swing plans", CalendarDays],
      ["Market check", Activity],
    ],
  },
  {
    label: "TRADING",
    items: [
      ["Paper portfolio", Wallet],
      ["Alerts", Bell],
      ["Risk management", ShieldCheck],
      ["Strategy lab", FlaskConical],
    ],
  },
  {
    label: "RESEARCH",
    items: [
      ["Pre-market brief", Sunrise],
      ["News intelligence", Newspaper],
      ["Trading copilot", Sparkles],
      ["Daily plans", ListChecks],
      ["Swing research", Activity],
      ["NSE market", Radio],
    ],
  },
] as const;
const pages = [
  ...groups.flatMap((g) => g.items.map((x) => String(x[0]))),
  "Connections",
  "Paper trades", "Manual trades",
  "Watchlist",
];
const subtitles: Record<string, string> = {
  "Market check":
    "Upstox · Prices every second in session · Market scan about once a minute",
  "NSE market": "NSE MCP · Intraday quotes delayed 1–3 min · Research only",
  "Daily plans":
    "Automatic NSE screen · Next-session paper scenarios · No orders",
  "Swing research":
    "NSE Bhavcopy MCP · End-of-day research · Unadjusted prices",
  "Stock scanner":
    "Screen the replay universe with configurable technical filters.",
  Opportunities:
    "Synthetic replay scores · Open Swing research for published NSE data.",
  "Swing plans":
    "Full NSE cash scan · Pick holding duration (2d to 6 mo) · Upstox V3 daily history · No orders",
  "News intelligence":
    "Authorized announcements and observations from the market replay.",
  "Strategy lab":
    "Configure rules and test them against completed replay bars.",
  "Manual trades": "Your simulated orders, positions and results.",
  "Paper portfolio":
    "Positions, executions and notes for your simulated account.",
  "Risk management": "Configure exposure limits and paper execution controls.",
  Alerts: "Monitor market conditions across the replay universe.",
  "Trading copilot":
    "Synthetic replay and imported news · For NSE data, open Swing research.",
  Connections: "Manage your market data and intelligence providers.",
};
const liveHints: Record<string, string> = {
  "Stock scanner":
    "Search NSE stocks and compare intraday setups.",
  Opportunities:
    "Intraday breakout plans · Paper only",
  "Swing plans":
    "Delivery setups · Paper only",
  "Trading copilot":
    "Include one dashboard ticker in each question. Use Market check for other NSE stocks.",
  "Pre-market brief": "Upstox prior-session range and last trade comparison.",
};
const slug = (x: string) => x.toLowerCase().replaceAll(" ", "-");

export default function Terminal() {
  const [dayMode,setDayMode]=useState(false);
  const [nseTicker, setNseTicker] = useState("");
  const [snapshot, setS] = useState<Snapshot | null>(null),
    [page, setPage] = useState("Market overview"),
    [symbol, setSymbol] = useState("NIFTY");
  const [modal, setModal] = useState(""),
    [err, setErr] = useState(""),
    [toast, setToast] = useState(""),
    [menu, setMenu] = useState(false),
    [home, setHome] = useState(true),
    [history, setHistory] = useState<string[]>([]),
    [play, setPlay] = useState(false),
    [sector, setSector] = useState(""),
    [orderSym, setOrderSym] = useState("");
  const [layout, setLayout] = useState({ sectors: true, feed: true });
  const [transport, setTransport] = useState("Connecting"),
    [split, setSplit] = useState(0);
  const paperPage = [
    "Paper portfolio",
    "Strategy lab",
    "Alerts",
    "Risk management",
    "News intelligence",
  ].includes(page);
  const base = Boolean(snapshot?.replay) === paperPage ? snapshot : null;
  const live = !!base?.source.includes("Upstox");
  const explore = live && home && page==="Market overview";
  const useFeed =
    live &&
    [
      "Market overview",
      "Paper trades", "Manual trades",
      "Stock",
      "Swing research",
      "Daily plans",
      "Watchlist",
      "Market check",
      "Stock scanner",
      "Opportunities",
      "Swing plans",
    ].includes(page);
  const feed = usePriceFeed(useFeed);
  const s =
    base && live ? dashboard(base, feed) : base;
  const snap = useRef(s);
  snap.current = s;
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++revision.current;
    try {
      const data = await api<Snapshot>(
        paperPage ? "snapshot?replay=true" : "snapshot",
      );
      if (seq === revision.current) {
        setS(data);
        setErr("");
      }
    } catch (e) {
      if (seq === revision.current) {
        setErr((e as Error).message);
        setPlay(false);
      }
    }
  }, [paperPage]);
  useEffect(() => {
    void refresh();
    return () => {
      revision.current++;
    };
  }, [refresh]);
  useEffect(() => {
    try {
      const recent = JSON.parse(localStorage.getItem("meridian.recent") || "[]");
      if(Array.isArray(recent)) setHistory(recent.filter(x=>typeof x==="string").slice(0,8));
    } catch {}
    const saved = Number(localStorage.getItem("meridian.chartSplit"));
    if (saved >= 48 && saved <= 72) setSplit(saved);
    const f = () => {
      const [path, query] = location.hash.slice(1).split("?");
      const ticker = new URLSearchParams(query).get("symbol") || "";
      setNseTicker(/^[A-Z0-9][A-Z0-9&.-]{0,29}$/.test(ticker) ? ticker : "");
      setHome(!path || path==="explore");
      setMenu(false);
      setDayMode(new URLSearchParams(query).get("mode")==="intraday");
      setPage(path==="stock"&&/^[A-Z0-9][A-Z0-9&.-]{0,29}$/.test(ticker) ? "Stock" : pages.find((p) => slug(p) === path) || "Market overview");
      document.querySelector("main")?.scrollTo({ top: 0 });
    };
    f();
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  useEffect(() => subscribe(refresh, setTransport), [refresh]);
  const notices = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!s) return;
    const seen = new Set(s.alerts.filter((a) => a.fired).map((a) => a.id));
    if (notices.current) {
      const a = s.alerts.find((a) => a.fired && !notices.current!.has(a.id));
      if (a)
        setToast(
          "Alert triggered · " +
            a.symbol +
            " " +
            a.field +
            " " +
            a.direction.toLowerCase() +
            " " +
            a.value,
        );
    }
    notices.current = seen;
  }, [s]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 5500);
    return () => clearTimeout(id);
  }, [toast]);
  const action: Action = async (path, body, msg) => {
    try {
      await api(path, body);
      await refresh();
      if (msg) setToast(msg);
      return true;
    } catch (e) {
      setToast((e as Error).message);
      return false;
    }
  };
  const advance = useCallback(async () => {
    const v = snap.current;
    if (!v || v.cursor >= v.last) {
      setPlay(false);
      return;
    }
    try {
      await api("advance", { cursor: v.cursor });
      await refresh();
    } catch (e) {
      setToast((e as Error).message);
      setPlay(false);
    }
  }, [refresh]);
  useEffect(() => {
    if (!play) return;
    const t = setInterval(advance, 4000);
    return () => clearInterval(t);
  }, [play, advance]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setModal((m) => (m === "command" ? "" : "command"));
      }
      if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
  function nav(p: string) {
    setHome(p==="Explore");
    if(p==="Explore") { location.hash="explore";setPage("Market overview");setMenu(false);setModal("");document.querySelector("main")?.scrollTo({top:0});return; }
    location.hash = slug(p);
    setPage(p);
    setMenu(false);
    setModal("");
    document.querySelector("main")?.scrollTo({ top: 0 });
  }
  function pick(k: string) {
    if(live && !s?.quotes.some(q=>q.symbol===k && q.sector==="Index")) {
      const list=[k,...history.filter(x=>x!==k)].slice(0,8);
      setHistory(list);
      try {localStorage.setItem("meridian.recent",JSON.stringify(list))}catch{}
      setMenu(false);setModal("");location.hash="stock?symbol="+encodeURIComponent(k);return;
    }
    setSymbol(k);
    nav("Market overview");
  }
  function ticket(k = symbol) {
    setOrderSym(k);
    setPlay(false);
    setModal("ticket");
  }
  const q = s?.quotes.find((q) => q.symbol === symbol);
  const wideScan =
    live && (page === "Stock scanner" || page === "Opportunities");
  const nseView = page==="Stock" ||
    wideScan ||
    page === "Paper trades" || page==="Manual trades" ||
    page === "Swing plans" ||
    page === "Market check" ||
    page === "NSE market" ||
    page === "Swing research" ||
    page === "Daily plans";
  useEffect(() => {
    if (nseView || live) setPlay(false);
  }, [nseView, live]);
  return (
    <div
      className={
        "app-shell investor " + (menu ? "mobile-open" : "")
      }
      style={
        split
          ? ({ "--chart-share": split + "%" } as React.CSSProperties)
          : undefined
      }
    >
      {menu && (
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setMenu(false)}
        />
      )}
      <aside className="sidebar" aria-label="All tools">
        <div className="brand">
          <Mark />
          <div>
            <Wordmark />
            <small>TRADING TERMINAL</small>
          </div>
          <button
            className="mobile-close iconbtn"
            aria-label="Close navigation"
            onClick={() => setMenu(false)}
          >
            <X />
          </button>
        </div>
        <div className="workspace-wrap">
          <button
            className="workspace-switch"
            title={nseView ? "Market data connections" : "Workspace settings"}
            onClick={() => nav(nseView ? "Connections" : "Risk management")}
          >
            <span className="workspace-icon">
              <Layers3 size={16} />
            </span>
            <span>
              {page === "Market check" || live
                ? "Upstox research"
                : nseView
                  ? "NSE research"
                  : "Paper workspace"}
            </span>
            <ChevronsUpDown size={13} />
          </button>
        </div>
        <nav>
          {live && <button className="nav-item" onClick={()=>nav("Explore")}><LayoutDashboard size={17}/>Explore</button>}
          <button className="nav-item" onClick={()=>nav("Manual trades")}><Wallet size={17}/>Manual paper trades</button>
          <button className="nav-item" onClick={()=>nav("Paper trades")}><Wallet size={17}/>Automatic paper trades</button>
          {groups.map((g) => (
            <div className="navgroup" key={g.label}>
              <div className="nav-label">{g.label}</div>
              {g.items.map(([name, Icon]) => (
                <button
                  key={name}
                  title={name}
                  className={"nav-item " + (page === name ? "active" : "")}
                  onClick={() => {
                    if (name === "Stock scanner") setSector("");
                    nav(name);
                  }}
                >
                  <Icon size={17} />
                  <span>{name === "Paper portfolio" ? "Replay portfolio" : name}</span>
                  {name === "Trading copilot" && (
                    <span className="ai-tag">AI</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button
            className={"nav-item " + (page === "Connections" ? "active" : "")}
            title="Connections"
            onClick={() => nav("Connections")}
          >
            <Database size={17} />
            <span>Connections</span>
          </button>
          {!nseView &&
            (() => {
              const isUpstox = Boolean(
                s?.source?.toLowerCase().includes("upstox"),
              );
              return (
                <div className="replay-control">
                  <span className="feed-status">
                    <i className={isUpstox ? "dot" : "dot amber"} />
                    {isUpstox ? s?.freshness || "Upstox Live" : "Demo feed"}
                  </span>
                  <div className="replay-time">
                    <span>
                      {s?.asof ? clock(s.asof) : "—"} <small>IST</small>
                    </span>
                    {!isUpstox && (
                      <div>
                        <button
                          className="iconbtn"
                          aria-label={play ? "Pause replay" : "Play replay"}
                          disabled={!s || s.cursor === s.last || !!err}
                          onClick={() => setPlay(!play)}
                        >
                          {play ? <Pause /> : <Play />}
                        </button>
                        <button
                          className="iconbtn"
                          aria-label="Advance replay one minute"
                          disabled={!s || s.cursor === s.last || !!err}
                          onClick={advance}
                        >
                          <SkipForward />
                        </button>
                      </div>
                    )}
                  </div>
                  <small className="muted">
                    {isUpstox
                      ? s?.source
                      : s && s.cursor === s.last
                        ? "Replay complete"
                        : play
                          ? "Replay running"
                          : "Replay paused"}
                  </small>
                </div>
              );
            })()}
          <div className="profile">
            <span className="avatar">PW</span>
            <div>
              <b>
                {page === "Market check" || live
                  ? "Upstox research"
                  : nseView
                    ? "NSE research"
                    : "Paper workspace"}
              </b>
              <small>Local account</small>
            </div>
            <button
              className="iconbtn"
              title="Risk settings"
              onClick={() => nav("Risk management")}
            >
              <Settings2 />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="invest-head">
         <div className="invest-row">
          <button aria-label="Meridian home" className="invest-brand" onClick={()=>nav("Explore")}><Mark/><Wordmark/></button>
          <button className="market-label" onClick={()=>nav("Explore")}>Stocks</button>
          <div className="top-actions">
            <button
              className="cmd-btn" aria-label="Search Meridian"
              onClick={() => {
                setModal("command");
              }}
            >
              <Search size={14} />
              <span>Search Meridian</span>
              <kbd>Ctrl K</kbd>
            </button>
            {!(nseView || live) && (
              <>
                <i />
                <span className="mode-chip">
                  <i className="dot" />
                  Paper mode
                </span>
              </>
            )}
            <button
              className="iconbtn bell"
              aria-label="View notifications"
              onClick={() => nav("Alerts")}
            >
              <Bell />
              {s?.alerts.some((a) => a.fired) && <b />}
            </button>
            <Health transport={transport} feed={feed} />
            <button title="Connections" className="user-mark" aria-label="Connections" onClick={()=>nav("Connections")}>P</button>
          </div>
         </div>
         <div className="invest-row invest-lower">
          <nav aria-label="Primary">
            {([["Explore","Explore"],["Intraday","Opportunities"],["Swing","Swing plans"],["Portfolio","Paper trades"],["Scanner","Stock scanner"],["Market check","Market check"]] as const).map(([label,key])=>
              <button key={key} aria-current={(key==="Explore" ? explore : key===page || (key==="Paper trades" && page==="Manual trades"))?"page":undefined} onClick={()=>nav(key)}>{label}</button>)}
            <button aria-current={page==="Watchlist"?"page":undefined} onClick={()=>nav("Watchlist")}>Watchlist</button>
          </nav>
          <div className="head-end">
            <button className="terminal-link" aria-pressed={!explore && page==="Market overview"} onClick={()=>{if(page==="Stock"&&s?.quotes.some(x=>x.symbol===nseTicker))setSymbol(nseTicker);nav("Market overview")}}><SquareTerminal size={15}/>Terminal</button>
            <button aria-label="Open navigation" className="all-tools" aria-expanded={menu} onClick={()=>setMenu(true)}><Menu size={17}/><span>More</span></button>
          </div>
         </div>
        </header>
        <Prices.Provider value={feed}>
          <main>
            {live && s && (explore || page!=="Market overview") && <Ticker quotes={s.quotes} pick={pick}/>}
            <div className={"content"+(explore?" explore-body":"")}>
              {!explore && page!=="Watchlist" && page!=="Stock" && <div className="page-head">
                <div>
                  <div className="market-kicker">
                    <span className="signal-bars">
                      <b />
                      <b />
                      <b />
                      <b />
                    </span>
                    INDIA EQUITIES
                  </div>
                  <h1>{page}</h1>
                  {page === "Market overview" ? (
                    <p>
                      <CalendarDays size={13} />
                      {live
                        ? s?.asof
                          ? new Date(s.asof * 1000).toLocaleDateString(
                              "en-IN",
                              {
                                timeZone: "Asia/Kolkata",
                                dateStyle: "full",
                              },
                            )
                          : "Waiting for Upstox"
                        : s
                          ? "Tuesday, 18 February 2025"
                          : "Loading…"}{" "}
                      <i /> <span>NSE &amp; BSE</span>
                    </p>
                  ) : (
                    <p>
                      {(live && liveHints[page]) ||
                        subtitles[page] ||
                        "Prior-session levels and post-open confirmation."}
                    </p>
                  )}
                </div>
                {!nseView && (
                  <div className="page-actions">
                    {page === "Market overview" && (
                      <button
                        className="secondary"
                        title="Open delayed NSE data"
                        onClick={() => nav("NSE market")}
                      >
                        <Radio size={14} />
                        NSE data
                      </button>
                    )}
                    {s && page === "Market overview" && (
                      <button
                        className="secondary"
                        onClick={() => {
                          setLayout(s.layout);
                          setModal("layout");
                        }}
                      >
                        <SlidersHorizontal size={14} />
                        Customize
                      </button>
                    )}
                    {live ? (
                      <button
                        className="primary"
                        onClick={() => nav("Market check")}
                      >
                        Market check
                      </button>
                    ) : (
                      <button
                        className="primary"
                        disabled={!s || !!err}
                        onClick={() => ticket()}
                      >
                        <Plus size={16} />
                        Paper order
                      </button>
                    )}
                  </div>
                )}
              </div>}
              {err && (
                <div className="error errorbar" role="alert">
                  {err} {s && "Displayed readings are stale."}
                  <button onClick={refresh}>Retry connection</button>
                </div>
              )}
              {useFeed && !explore && page!=="Stock" && <FeedLine />}
              {live && !explore && page!=="Watchlist" && !nseView && s && (
                <div
                  className={
                    s.feedError || s.quotes.length < 24
                      ? "error errorbar"
                      : "hint"
                  }
                  style={{ marginBottom: 16 }}
                >
                  {s.feedError || "Upstox"} · {s.quotes.length}/24 dashboard
                  quotes · {s.freshness} ·{" "}
                  {s.quotes.filter((x) => x.eligible).length} dashboard stocks
                  with recent trades and history.{" "}
                  <a className="symbol-btn" href="#market-check">
                    Verify NSE prices
                  </a>{" "}
                  ·{" "}
                  <a className="symbol-btn" href="#opportunities">
                    Full-market plans
                  </a>
                </div>
              )}
              {page==="Stock" && nseTicker ? <Equity key={nseTicker+dayMode} symbol={nseTicker} dayMode={dayMode} s={s} action={action}/> : explore && s ? <>
                <Explore s={s} pick={pick} nav={nav} history={history} edit={()=>setModal("watch")}/>
                <footer><span>Upstox · {s.freshness} · {clock(s.asof)} IST</span><span>Paper trading only</span></footer>
              </> : page==="Watchlist" && s ? <Watchlist s={s} pick={pick} edit={()=>setModal("watch")} /> : (page==="Paper trades"||page==="Manual trades") ? <>
                <nav className="mt-switch" aria-label="Paper accounts">
                  <a href="#paper-trades" aria-current={page==="Paper trades"?"page":undefined}>Automatic test</a>
                  <a href="#manual-trades" aria-current={page==="Manual trades"?"page":undefined}>Manual portfolio</a>
                </nav>
                {page==="Manual trades"?<ManualPortfolio/>:<div className={planStyles.wrap + " swing-desk"}><PaperForwardCard/></div>}
              </> : wideScan ? (
                <MarketPlans key={page} scanner={page === "Stock scanner"} />
              ) : page === "Swing plans" ? (
                <SwingPlans />
              ) : page === "Market check" ? (
                <MarketCheck
                  key={nseTicker}
                  initial={nseTicker}
                  configured={!!snapshot?.connections?.upstox}
                />
              ) : page === "Daily plans" ? (
                <DailyPlans />
              ) : page === "Swing research" ? (
                <SwingResearch key={nseTicker} initial={nseTicker} />
              ) : nseView ? (
                <NseMarket key={nseTicker} initial={nseTicker} />
              ) : !s ? (
                <div className={"panel empty prominent"+(err?"":" skel")}>
                  <Activity />
                  <h3>{err ? "Waiting for the API" : "Loading workspace…"}</h3>
                </div>
              ) : (
                <>
                  {page === "Market overview" && !q && (
                    <div className="panel pad form-stack">
                      <h2>{symbol} quote unavailable</h2>
                      <p>
                        Waiting for a matching quote. Select another instrument
                        or open Market check.
                      </p>
                      <div className="suggestions">
                        {s.quotes.map((x) => (
                          <button
                            key={x.symbol}
                            className="secondary"
                            onClick={() => pick(x.symbol)}
                          >
                            {x.symbol}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {page === "Market overview" && q && (
                    <Overview
                      s={s}
                      selected={q}
                      pick={pick}
                      palette={() => setModal("search")}
                      watchEdit={() => setModal("watch")}
                      navigate={nav}
                      onSector={(v) => {
                        setSector(v);
                        nav("Stock scanner");
                      }}
                    />
                  )}
                  {page === "Stock scanner" && (
                    <Scanner
                      s={s}
                      action={action}
                      pick={pick}
                      initialSector={sector}
                    />
                  )}
                  {page === "Strategy lab" && <Strategies s={s} />}
                  {page === "Paper portfolio" && (
                    <PortfolioView s={s} action={action} />
                  )}
                  {page === "Risk management" && (
                    <RiskView s={s} action={action} />
                  )}
                  {page === "News intelligence" && (
                    <NewsView s={s} action={action} />
                  )}
                  {page === "Alerts" && <AlertsView s={s} action={action} />}
                  {page === "Connections" && <Connections s={s} />}
                  {page === "Opportunities" && <Setups s={s} ticket={ticket} />}
                  {page === "Trading copilot" && (
                    <Copilot s={s} symbol={symbol} />
                  )}
                  {page === "Pre-market brief" && (
                    <PreMarket s={s} pick={pick} />
                  )}
                  <footer>
                    <span>
                      <i className={"dot " + (err ? "amber" : "")} />
                      {err ? "Disconnected" : transport} <em>·</em> {s.source}{" "}
                      <em>·</em> {s.asof ? clock(s.asof) : "—"} IST ·{" "}
                      {err ? "Stale" : s.freshness}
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
                </>
              )}
            </div>
          </main>
        </Prices.Provider>
      </div>
      {s && !live && !nseView && modal === "ticket" && (
        <Ticket
          s={s}
          initial={orderSym}
          refresh={refresh}
          close={() => setModal("")}
        />
      )}
      {s && (modal === "search" || modal === "watch") && (
        <InstrumentDialog
          s={s}
          mode={modal}
          close={() => setModal("")}
          pick={pick}
          action={action}
        />
      )}
      {s && modal === "layout" && (
        <Modal title="Customize overview" close={() => setModal("")}>
          <div className="form-stack">
            {(["sectors", "feed"] as const).map((k, i) => (
              <label className="checkrow" key={k}>
                <Switch
                  aria-label={i === 0 ? "Sector heatmap" : "Market pulse"}
                  checked={layout[k]}
                  onCheckedChange={(checked) =>
                    setLayout({ ...layout, [k]: checked })
                  }
                />
                {["Sector heatmap", "Market pulse"][i]}
              </label>
            ))}
            <label>
              Chart width · {split || 62}%
              <input
                type="range"
                min="48"
                max="72"
                value={split || 62}
                onChange={(e) => setSplit(+e.target.value)}
              />
            </label>
            <button
              className="primary"
              onClick={async () => {
                if (await action("layout", layout, "Layout saved")) {
                  localStorage.setItem(
                    "meridian.chartSplit",
                    String(split || 62),
                  );
                  setModal("");
                }
              }}
            >
              Save layout
            </button>
          </div>
        </Modal>
      )}
      {modal === "command" && (
        <StockSearch live={live} quotes={s?.quotes||[]} history={live?history:[]} pages={live?["Explore",...pages]:pages} nav={nav} pick={pick} close={()=>setModal("")}/>
      )}
      {toast && (
        <div role="status" className="toast">
          {toast}
          <button
            className="iconbtn"
            onClick={() => setToast("")}
            aria-label="Dismiss message"
          >
            <X />
          </button>
        </div>
      )}
    </div>
  );
}
