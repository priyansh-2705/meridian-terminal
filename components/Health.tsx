"use client";
import { useState, useEffect } from "react";
import { Activity } from "lucide-react";
import { Modal } from "./Dialogs";
import type { usePrices } from "../lib/livePrices";
import "./health.css";
type Diagnostics = {
  engine: string;
  lastCheck?: string;
  lastMarket?: string;
  error?: string;
  evaluation?: string;
  skipped: string[];
  tickCount: number;
  lastTick?: number;
  feedAge?: number;
  boardAt?: number;
  boardError: boolean;
  samples: number;
  failed: number;
  p95?: number;
  alerts: string;
};
const stamp = (s?: number | string) =>
  s
    ? new Date(s).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }) + " IST"
    : "—";
function Details({
  transport,
  feed,
}: {
  transport: string;
  feed: ReturnType<typeof usePrices>;
}) {
  const [result, set] = useState<{ data: Diagnostics; ms: number }>(),
    [error, fail] = useState(false);
  useEffect(() => {
    let disposed = false,
      timer: ReturnType<typeof setTimeout>;
    async function update() {
      const start = performance.now(),
        ac = new AbortController(),
        timeout = setTimeout(() => ac.abort(), 6000);
      try {
        const r = await fetch("/api/upstox/health", {
          cache: "no-store",
          signal: ac.signal,
        });
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!disposed) {
          set({ data, ms: Math.round(performance.now() - start) });
          fail(false);
        }
      } catch {
        if (!disposed) fail(true);
      } finally {
        clearTimeout(timeout);
        if (!disposed) timer = setTimeout(update, 5000);
      }
    }
    void update();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, []);
  const d = result?.data;
  const rows = (obj: Record<string, string | number>) =>
    Object.entries(obj).map(([k, v]) => (
      <div key={k}>
        <span>{k}</span>
        <b>{v}</b>
      </div>
    ));
  if (error)
    return (
      <p role="alert">
        Diagnostics unavailable. Check that the updated Meridian backend is
        running.
      </p>
    );
  return d ? (
    <div className="health-grid">
      <h3>Market data</h3>
      {rows({
        "Browser connection":
          transport === "Connected" ? "WebSocket" : transport,
        "Broker feed": feed.state,
        "Symbols in feed": d.tickCount,
        "Latest trade": stamp(d.lastTick),
        "Last feed packet": d.feedAge != null ? d.feedAge + "s ago" : "—",
        "Market scan": d.boardError
          ? "Provider error"
          : stamp(d.boardAt ? d.boardAt * 1000 : undefined),
      })}
      <h3>Paper trading</h3>
      {rows({
        Engine: d.error ? "Error · " + d.error : d.engine,
        "Last successful check": stamp(d.lastCheck),
        "Last fresh evaluation": stamp(d.lastMarket),
        "Quote status": d.evaluation || "Waiting",
        "Skipped positions": d.skipped.join(", ") || "—",
        Telegram: d.alerts,
      })}
      <h3>API performance</h3>
      {rows({
        "Health round trip": result.ms + " ms",
        "Backend p95": d.p95 != null ? d.p95 + " ms" : "—",
        "Failed requests": d.failed + " of last " + d.samples,
      })}
      <small>
        Updates every 5 seconds · Backend statistics cover up to 200 requests
        since startup.
      </small>
    </div>
  ) : (
    <div className="skel" style={{ height: 220 }} />
  );
}
export default function Health({
  transport,
  feed,
}: {
  transport: string;
  feed: ReturnType<typeof usePrices>;
}) {
  const [open, set] = useState(false);
  useEffect(() => {
    if (
      window.isSecureContext &&
      "serviceWorker" in navigator &&
      process.env.NODE_ENV === "production"
    )
      navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return (
    <>
      <button
        className="iconbtn"
        title="System health"
        aria-label="System health"
        onClick={() => set(true)}
      >
        <Activity
          size={18}
          color={transport === "Connected" ? "var(--mint)" : "#e5b975"}
        />
      </button>
      {open && (
        <Modal title="System health" close={() => set(false)}>
          <Details transport={transport} feed={feed} />
        </Modal>
      )}
    </>
  );
}
