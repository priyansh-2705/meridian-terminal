"use client";
import { useEffect, useRef, useState } from "react";
import { Spark } from "./visuals";
import { latest, usePrices } from "../lib/livePrices";
import type { Quote } from "../lib/types";

type Bar = { time: string; close: number };
type Session = {
  symbol: string;
  day: string;
  times: number[];
  values: number[];
};
const keys = new Map<string, string>([
  ["NIFTY", "NSE_INDEX|Nifty 50"],
  ["BANKNIFTY", "NSE_INDEX|Nifty Bank"],
  ["SENSEX", "BSE_INDEX|SENSEX"],
  ["INDIAVIX", "NSE_INDEX|India VIX"],
]);
const cache = new Map<string, { at: number; data: Promise<Session> }>();
const waiting: Array<() => void> = [];
let active = 0;
const ist = (ms: number) => new Date(ms + 19800000).toISOString();
const minute = (time: string) =>
  Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16));
function timeout(ms: number) {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}
async function read(symbol: string): Promise<Session> {
  if (active >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    const s = encodeURIComponent(symbol);
    let key = keys.get(symbol);
    if (!key) {
      const res = await fetch("/api/upstox/quote?symbol=" + s, {
        signal: timeout(14000),
      });
      if (!res.ok) throw Error();
      const q = await res.json();
      if (q.symbol !== symbol || !q.instrumentKey) throw Error();
      key = String(q.instrumentKey);
      keys.set(symbol, key);
    }
    const res = await fetch(
      "/api/equity?part=chart&symbol=" +
        s +
        "&range=1D&key=" +
        encodeURIComponent(key),
      { cache: "no-store", signal: timeout(27000) },
    );
    if (!res.ok) throw Error();
    const rows: Bar[] = await res.json();
    const day = rows.at(-1)?.time.slice(0, 10);
    if (!day || day > ist(Date.now()).slice(0, 10)) throw Error();
    const candles = rows.filter(
      (b) =>
        b.time.startsWith(day) &&
        minute(b.time) >= 555 &&
        minute(b.time) < 930 &&
        b.close > 0,
    );
    return {
      symbol,
      day,
      times: candles.map((b) => minute(b.time)),
      values: candles.map((b) => b.close),
    };
  } finally {
    active--;
    waiting.shift()?.();
  }
}
function load(symbol: string) {
  const now = Date.now(),
    entry = cache.get(symbol);
  if (entry && now - entry.at < 25000) return entry.data;
  const data = read(symbol);
  cache.set(symbol, { at: now, data });
  if (cache.size > 150) cache.delete(cache.keys().next().value!);
  return data;
}
export default function IntradaySpark({
  symbol,
  quote,
  fill = false,
}: {
  symbol: string;
  quote?: Quote;
  fill?: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const [session, set] = useState<Session | null>();
  const feed = usePrices(),
    tick = latest(feed, symbol, quote?.asof ?? null);
  const replay = !!quote && !quote.source.includes("Upstox");
  useEffect(() => {
    if (replay) return;
    let visible = false,
      disposed = false,
      pending = false,
      timer: ReturnType<typeof setTimeout>;
    async function update() {
      clearTimeout(timer);
      if (!visible || document.hidden || disposed || pending) return;
      pending = true;
      let failed = false;
      try {
        const result = await load(symbol);
        if (!disposed) set(result);
      } catch {
        failed = true;
        if (!disposed) set(null);
      } finally {
        pending = false;
        const t = minute(ist(Date.now()));
        if (!disposed && visible)
          timer = setTimeout(update, failed ? 30000 : t >= 555 && t < 932 ? 30000 : 120000);
      }
    }
    const obs = new IntersectionObserver(
      ([e]) => {
        visible = e.isIntersecting;
        void update();
      },
      { rootMargin: "150px" },
    );
    obs.observe(host.current!);
    document.addEventListener("visibilitychange", update);
    return () => {
      disposed = true;
      clearTimeout(timer);
      obs.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [symbol, replay]);
  const data = session?.symbol === symbol ? session : undefined;
  const time = ist(((tick?.trade ?? quote?.asof) || 0) * 1000);
  const day = time.slice(0, 10),
    t = minute(time),
    price = tick?.price ?? quote?.price;
  const times = data?.times.slice() ?? [],
    values = data?.values.slice() ?? [];
  const end = times.at(-1) ?? 0;
  if (data && price && day === data.day && t >= 555 && t < 930 && t >= end) {
    if (t === end) values[values.length - 1] = price;
    else {
      times.push(t);
      values.push(price);
    }
  }
  const outdated = data && day > data.day && t >= 555;
  const ready = !replay && data && !outdated && values.length > 1;
  const fmt = (m: number) =>
    String(Math.floor(m / 60)).padStart(2, "0") +
    ":" +
    String(m % 60).padStart(2, "0");
  const label = ready
    ? symbol +
      " · " +
      data.day +
      " · " +
      fmt(times[0]) +
      "–" +
      fmt(times.at(-1)!) +
      " IST · 1 min"
    : replay
      ? "Replay"
      : session === null || outdated
        ? "1D unavailable"
        : data
          ? "Awaiting trades"
          : "Loading…";
  const old = ready && data.day !== ist(Date.now()).slice(0, 10);
  return (
    <span
      ref={host}
      className="session-line"
      title={label}
      role="img"
      aria-label={label}
      data-session={ready ? data.day : undefined}
    >
      {ready ? (
        <>
          <Spark
            values={values}
            times={times}
            positive={quote ? quote.pct >= 0 : values.at(-1)! >= values[0]}
            fill={fill}
          />
          {old && (
            <span className="session-date">
              {data.day.slice(5).split("-").reverse().join("/")}
            </span>
          )}
        </>
      ) : (
        <span>{label}</span>
      )}
    </span>
  );
}
