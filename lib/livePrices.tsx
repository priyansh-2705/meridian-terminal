"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { Snapshot } from "./types";

type Tick = [price: number, tradeMs: number, previousClose: number | null];
type Feed = { state: string; ticks: Record<string, Tick>; checked: number };
const empty: Feed = { state: "Connecting", ticks: {}, checked: 0 };
export const Prices = createContext<Feed>(empty);
export const usePrices = () => useContext(Prices);

export function usePriceFeed(enabled: boolean) {
  const [feed, setFeed] = useState(empty);
  useEffect(() => {
    if (!enabled) {
      setFeed(empty);
      return;
    }
    let active = true,
      controller: AbortController | null = null;
    let pushed = false;
    function receive(evt: Event) {
      const data = (evt as CustomEvent<Feed | null>).detail;
      pushed = !!data;
      controller?.abort();
      controller = null;
      setFeed(data ? { ...data, checked: Date.now() } : empty);
      if (!data) void update();
    }
    window.addEventListener("meridian-prices", receive);
    window.dispatchEvent(new Event("meridian-resume"));
    async function update() {
      if (pushed || document.hidden || controller) return;
      const request = new AbortController();
      controller = request;
      const timeout = setTimeout(() => request.abort(), 3800);
      try {
        const r = await fetch("/api/upstox/ticks", {
          cache: "no-store",
          signal: request.signal,
        });
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!data.ticks || !data.state) throw Error();
        if (active && controller === request)
          setFeed({ ...data, checked: Date.now() });
      } catch {
        if (active && controller === request)
          setFeed({ ...empty, state: "Unavailable" });
      } finally {
        clearTimeout(timeout);
        if (controller === request) controller = null;
      }
    }
    function visibility() {
      pushed = false;
      controller?.abort();
      controller = null;
      setFeed(empty);
      if (!document.hidden) void update();
    }
    void update();
    const id = setInterval(update, 1000);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      window.removeEventListener("meridian-prices", receive);
      controller?.abort();
      clearInterval(id);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [enabled]);
  return enabled ? feed : empty;
}

export function latest(feed: Feed, symbol: string, baseline: number | null) {
  const t = feed.ticks[symbol];
  if (
    feed.state !== "Streaming" ||
    !Array.isArray(t) ||
    !Number.isFinite(t[0]) ||
    t[0] <= 0 ||
    !Number.isFinite(t[1]) ||
    t[1] < (baseline || 0) * 1000 ||
    t[1] > feed.checked + 5000
  )
    return null;
  const [price, ms, previous] = t;
  const trade = ms / 1000;
  const status = feed.checked - ms > 60000 ? "Stale" : "Recent";
  return {
    price,
    trade,
    status,
    previous,
    pct: previous && previous > 0 ? 100 * (price / previous - 1) : null,
  };
}

export function dashboard(s: Snapshot, feed: Feed): Snapshot {
  if (feed.state !== "Streaming") return s;
  const quotes = s.quotes.map((q) => {
    const t = latest(feed, q.symbol, q.asof);
    if (!t) return q;
    const prev = t.previous || q.price - q.change;
    return {
      ...q,
      source: "Upstox V3",
      asof: t.trade,
      freshness: t.status,
      price: t.price,
      change: t.price - prev,
      pct: t.pct ?? (prev > 0 ? 100 * (t.price / prev - 1) : q.pct),
    };
  });
  return {
    ...s,
    quotes,
    source: "Upstox V3 · read only",
    asof: Math.max(...quotes.map((q) => q.asof || 0), s.asof || 0),
  };
}

const tradeClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour12: false,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const datedTrade = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function quoteTime(tick: ReturnType<typeof latest>) {
  if (!tick) return "Snapshot";
  return tick.status === "Stale"
    ? "Stale · " + datedTrade.format(tick.trade * 1000)
    : tradeClock.format(tick.trade * 1000);
}

export function FeedLine() {
  const f = usePrices();
  const stream = f.state === "Streaming",
    closed = f.state === "Outside session";
  const stamp = f.checked
    ? new Date(f.checked).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Kolkata",
        hour12: false,
      })
    : "";
  return (
    <div
      className="hint"
      style={{
        marginBottom: 14,
        display: "flex",
        gap: 10,
        alignItems: "center",
        flexWrap: "wrap",
      }}
    >
      <strong style={{ color: stream ? "#71dfb3" : "#e5b975" }}>
        {stream
          ? "Upstox · 1s price refresh"
          : closed
            ? "Market closed"
            : f.state + " · snapshot prices"}
      </strong>
      <span>
        {stream
          ? "Last check " + stamp + " IST · ● Live quotes"
          : closed
            ? "Last available prices"
            : "Waiting for the Upstox stream. Verify trade times before comparing."}
      </span>
    </div>
  );
}
