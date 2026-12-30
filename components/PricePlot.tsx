"use client";
import { memo, useEffect, useState, useRef, useId } from "react";
import {
  ChartCandlestick,
  ChartLine,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import { money, signed } from "../lib/types";
export type Candle = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
export type Levels = {
  entry: number;
  stop: number;
  target: number;
  pullbackLow?: number;
  pullbackHigh?: number;
};
export const periods = ["1D", "1W", "1M", "3M", "6M", "1Y", "3Y", "5Y", "All"];
function Plot({
  bars,
  range,
  choose,
  reference,
  quote,
  levels,
  loading,
}: {
  bars: Candle[];
  range: string;
  choose: (r: string) => void;
  reference?: number;
  quote?: number;
  levels?: Levels;
  loading: boolean;
}) {
  const [candles, setCandles] = useState(false),
    [hover, setHover] = useState<number | null>(null),
    [zoom, setZoom] = useState(1),
    [end, setEnd] = useState(0),
    [full, setFull] = useState(false);
  const host = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; offset: number } | null>(null);
  const [w, width] = useState(750);
  const id = useId().replace(/[^a-z0-9]/gi, "");
  useEffect(() => {
    const o = new ResizeObserver(([e]) =>
      width(Math.max(200, e.contentRect.width)),
    );
    o.observe(host.current!);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFull(false);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  useEffect(() => {
    setHover(null);
    setZoom(1);
    setEnd(0);
  }, [range]);
  const count = Math.min(
    bars.length,
    Math.max(12, Math.ceil(bars.length / zoom)),
  );
  const offset = Math.max(0, Math.min(bars.length - count, end)),
    visible = bars.slice(bars.length - count - offset, bars.length - offset);
  const lines = levels
    ? ([
        ["Target", levels.target, "#23d9ae"],
        ["Entry", levels.entry, "#70afff"],
        ["Stop", levels.stop, "#ff805f"],
      ] as const)
    : [];
  const min = Math.min(
    ...visible.map((b) => (candles ? b.low : b.close)),
    ...lines.map((l) => l[1]),
  );
  const max = Math.max(
    ...visible.map((b) => (candles ? b.high : b.close)),
    ...lines.map((l) => l[1]),
  );
  const first = reference || bars[0]?.close,
    last = bars.at(-1)?.close ?? 0;
  const color = (quote ?? last) >= first ? "#1cd6a6" : "#ff693e";
  const h = full
    ? Math.max(265, window.innerHeight - 180)
    : w < 500
      ? 246
      : 350;
  const plot = w - (levels ? 86 : 10);
  const x = (i: number) =>
    6 + (plot - 10) * (count === 1 ? 0.5 : i / (count - 1));
  const y = (v: number) =>
    max === min ? h / 2 : h - 22 - ((v - min) * (h - 44)) / (max - min);
  const path = visible
    .map(
      (b, i) => (i ? "L" : "M") + x(i).toFixed(2) + " " + y(b.close).toFixed(2),
    )
    .join(" ");
  const idx = hover === null ? -1 : Math.min(count - 1, hover),
    focus = visible[idx];
  const time = (t: string) =>
    new Date(t + "+05:30").toLocaleDateString("en-GB", {
      timeZone: "Asia/Kolkata",
      month: "short",
      day: range === "All" ? undefined : "numeric",
      year: ["1D", "1W"].includes(range) ? undefined : "2-digit",
    }) + (["1D", "1W"].includes(range) ? " · " + t.slice(11, 16) : "");
  function move(e: React.PointerEvent<SVGSVGElement>) {
    const left = e.currentTarget.getBoundingClientRect().left;
    if (drag.current && zoom > 1)
      setEnd(
        Math.min(
          bars.length - count,
          Math.max(
            0,
            drag.current.offset +
              Math.round(((e.clientX - drag.current.x) * count) / plot),
          ),
        ),
      );
    setHover(
      Math.min(
        count - 1,
        Math.max(
          0,
          Math.round(((e.clientX - left - 6) * (count - 1)) / (plot - 10)),
        ),
      ),
    );
  }
  return (
    <div ref={host} className={"eq-plot" + (full ? " eq-full" : "")}>
      <div className="plot-top">
        <span>
          {focus ? (
            <>
              <b>{money(focus.close)}</b> · {time(focus.time)}
              {candles && w > 550
                ? " · O " +
                  focus.open +
                  "  H " +
                  focus.high +
                  "  L " +
                  focus.low
                : ""}
            </>
          ) : bars.length ? (
            <>
              {time(visible[0].time)} – {time(visible[count - 1].time)}{" "}
              {range !== "1D" && (
                <b className={last >= first ? "pos" : "neg"}>
                  {signed(100 * (last / first - 1))}%
                </b>
              )}
            </>
          ) : (
            "Price history"
          )}
        </span>
        <div>
          <button
            aria-label="Zoom out"
            disabled={zoom === 1}
            onClick={() => setZoom(Math.max(1, zoom / 2))}
          >
            <Minus />
          </button>
          <button
            aria-label="Zoom in"
            disabled={count <= 12}
            onClick={() => setZoom(zoom * 2)}
          >
            <Plus />
          </button>
          {zoom > 1 && (
            <button
              aria-label="Reset zoom"
              onClick={() => {
                setZoom(1);
                setEnd(0);
              }}
            >
              <RotateCcw />
            </button>
          )}
          <button
            aria-label={full ? "Exit full screen" : "Full screen"}
            onClick={() => setFull(!full)}
          >
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>
      {bars.length ? (
        <svg
          width="100%"
          height={h}
          role="img"
          aria-label={range + " price chart, arrow keys to inspect"}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              setHover(
                Math.min(
                  count - 1,
                  Math.max(
                    0,
                    (hover ?? count - 1) + (e.key === "ArrowRight" ? 1 : -1),
                  ),
                ),
              );
            }
          }}
          onPointerMove={move}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, offset };
            move(e);
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onPointerLeave={() => {
            setHover(null);
            drag.current = null;
          }}
        >
          <defs>
            <linearGradient id={id} x2="0" y2="1">
              <stop stopColor={color} stopOpacity=".12" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {first >= min && first <= max && (
            <line
              x2={plot}
              y1={y(first)}
              y2={y(first)}
              stroke="#424849"
              strokeDasharray="4 4"
            />
          )}
          {levels?.pullbackLow && levels?.pullbackHigh && (
            <rect
              x={0}
              y={y(levels.pullbackHigh)}
              width={plot}
              height={Math.max(
                0,
                y(levels.pullbackLow) - y(levels.pullbackHigh),
              )}
              fill="#f3bd4922"
            />
          )}
          {candles ? (
            visible.map((b, i) => {
              const c = b.close >= b.open ? "#19ce9d" : "#fc724e";
              const bw = Math.max(0.6, Math.min(15, (plot / count) * 0.66));
              return (
                <g key={b.time}>
                  <line
                    x1={x(i)}
                    x2={x(i)}
                    y1={y(b.high)}
                    y2={y(b.low)}
                    stroke={c}
                    strokeWidth={Math.min(1, bw)}
                  />
                  <rect
                    x={x(i) - bw / 2}
                    y={y(Math.max(b.open, b.close))}
                    width={bw}
                    height={Math.max(1, Math.abs(y(b.open) - y(b.close)))}
                    fill={c}
                  />
                </g>
              );
            })
          ) : (
            <>
              <path
                d={path + " L" + x(count - 1) + " " + h + " L6 " + h + "Z"}
                fill={"url(#" + id + ")"}
              />
              <path
                d={path}
                fill="none"
                stroke={color}
                strokeWidth={2.3}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <circle
                cx={x(count - 1)}
                cy={y(visible[count - 1].close)}
                r={3}
                fill={color}
              />
            </>
          )}
          {lines.map(([label, v, c]) => (
            <g key={label}>
              <line
                x2={plot}
                y1={y(v)}
                y2={y(v)}
                stroke={c}
                strokeDasharray="5 5"
              />
              <text
                x={w - 2}
                y={y(v) - 3}
                textAnchor="end"
                fontSize="11"
                fill={c}
              >
                {label}
              </text>
              <text
                x={w - 2}
                y={y(v) + 11}
                textAnchor="end"
                fontSize="11"
                fill={c}
              >
                {money(v)}
              </text>
            </g>
          ))}
          {focus && (
            <g>
              <line x1={x(idx)} x2={x(idx)} y2={h} stroke="#6e7779" />
              <circle
                cx={x(idx)}
                cy={y(focus.close)}
                r="5"
                fill={color}
                stroke="#141718"
                strokeWidth={2}
              />
            </g>
          )}
        </svg>
      ) : (
        <div
          className={loading ? "eq-blank skel" : "eq-blank"}
          style={{ height: h }}
        >
          {loading
            ? "Loading prices…"
            : "No price history for this range. Try another period."}
        </div>
      )}
      <div className="plot-bottom">
        {periods.map((r) => (
          <button key={r} aria-pressed={range === r} onClick={() => choose(r)}>
            {r}
          </button>
        ))}
        <button
          aria-label={candles ? "Line chart" : "Candlestick chart"}
          onClick={() => setCandles(!candles)}
        >
          {candles ? <ChartLine /> : <ChartCandlestick />}
        </button>
      </div>
    </div>
  );
}

export const PricePlot = memo(Plot);
