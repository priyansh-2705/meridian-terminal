"use client";
import StockIcon from "./StockIcon";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  CandlestickChart,
  ChartLine,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  Columns2,
  Maximize2,
  Minimize2,
  Minus,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  api,
  clock,
  num,
  signed,
  type Bar,
  type Order,
  type Quote,
} from "../lib/types";

export default function MarketChart({
  quote,
  cursor,
  select,
  onCompare,
  sync,
  orders,
  stop,
}: {
  quote: Quote;
  cursor: number;
  select: () => void;
  onCompare?: () => void;
  sync?: boolean;
  orders?: Order[];
  stop?: number;
}) {
  const container = useRef<HTMLDivElement>(null),
    panel = useRef<HTMLElement>(null);
  const [minutes, setMinutes] = useState(3),
    [line, setLine] = useState(false),
    [full, setFull] = useState(false);
  const [indicators, setIndicators] = useState<string[]>([]),
    [menu, setMenu] = useState(false);
  const [bars, setBars] = useState<Bar[]>([]),
    [bar, setBar] = useState<Bar | null>(null),
    [error, setError] = useState("");
  const [draw, setDraw] = useState(false),
    drawing = useRef(false);
  drawing.current = draw;
  const [barSource, setBarSource] = useState("");
  const broker = quote.source.includes("Upstox");
  useEffect(() => {
    let valid = true;
    let timer: ReturnType<typeof setTimeout>;
    setBars([]);
    setBar(null);
    setBarSource("");
    function refresh() {
      setError("");
      api<{ bars: Bar[]; source: string; freshness?: string; asof: number }>(
        `history/${quote.symbol}?minutes=${minutes}&cursor=${cursor}`,
      )
        .then((d) => {
          if (valid) {
            if (broker !== d.source.includes("Upstox"))
              throw Error("Data source changed. Refresh the workspace.");
            setBarSource(
              broker
                ? d.source +
                    " · " +
                    d.freshness +
                    " · " +
                    new Date(d.asof * 1000).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    }) +
                    " IST"
                : "Synthetic replay",
            );
            setBars(d.bars);
            setBar(d.bars.at(-1) || null);
          }
        })
        .catch((e) => {
          if (valid) {
            setBarSource("");
            setError(e.message);
            setBars([]);
            setBar(null);
          }
        })
        .finally(() => {
          if (valid && broker) timer = setTimeout(refresh, 30000);
        });
    }
    refresh();
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [quote.symbol, minutes, cursor, broker]);
  useEffect(() => {
    const fn = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", fn);
    return () => document.removeEventListener("fullscreenchange", fn);
  }, []);
  useEffect(() => {
    if (!container.current || !bars.length) return;
    const chart = createChart(container.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#121619" },
        textColor: "#889198",
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 10,
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: "#20262b", style: LineStyle.Dashed },
        horzLines: { color: "#262c30", style: LineStyle.Dashed },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.1, bottom: 0.27 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
        tickMarkFormatter: (t: Time) => clock(Number(t)),
      },
      localization: {
        timeFormatter: (t: Time) => clock(Number(t)) + " IST",
        priceFormatter: (p: number) => num(p),
      },
    });
    const rows = bars.map((b) => ({ ...b, time: b.time as UTCTimestamp }));
    const priceSeries = line
      ? chart.addSeries(LineSeries, { color: "#64dbae", lineWidth: 2 })
      : chart.addSeries(CandlestickSeries, {
          upColor: "#53d5a1",
          downColor: "#e87780",
          wickUpColor: "#61d8a8",
          wickDownColor: "#e57882",
          borderVisible: false,
          priceLineStyle: LineStyle.Dashed,
        });
    priceSeries.setData(rows.map((b) => ({ ...b, value: b.close })));
    if (stop)
      priceSeries.createPriceLine({
        price: stop,
        title: "Stop",
        color: "#e18a91",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
      });
    const markers = (orders || [])
      .filter(
        (o) => o.symbol === quote.symbol && o.status === "Filled" && o.filledAt,
      )
      .flatMap((o) => {
        const row = rows.findLast((b) => Number(b.time) < o.filledAt!);
        return row
          ? [
              {
                time: row.time,
                position:
                  o.side === "Buy"
                    ? ("belowBar" as const)
                    : ("aboveBar" as const),
                shape:
                  o.side === "Buy"
                    ? ("arrowUp" as const)
                    : ("arrowDown" as const),
                color: o.side === "Buy" ? "#8ceab8" : "#ef959f",
                text: o.side + " " + o.quantity,
              },
            ]
          : [];
      })
      .sort((a, b) => Number(a.time) - Number(b.time));
    if (markers.length) createSeriesMarkers(priceSeries, markers);
    const levelKey = "meridian.level." + quote.symbol;
    let level: ReturnType<typeof priceSeries.createPriceLine> | null = null;
    function drawLevel(price: number) {
      if (level) priceSeries.removePriceLine(level);
      level = priceSeries.createPriceLine({
        price,
        title: "Level",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        color: "#d8b777",
      });
    }
    const saved = Number(localStorage.getItem(levelKey));
    if (saved > 0) drawLevel(saved);
    chart.subscribeClick((p) => {
      if (drawing.current && p.point) {
        const value = priceSeries.coordinateToPrice(p.point.y);
        if (value !== null && value > 0) {
          drawLevel(value);
          localStorage.setItem(levelKey, String(value));
          setDraw(false);
        }
      }
    });
    const clear = () => {
      if (level) {
        priceSeries.removePriceLine(level);
        level = null;
      }
      localStorage.removeItem(levelKey);
    };
    const clearEvent = "meridian.clear." + quote.symbol;
    window.addEventListener(clearEvent, clear);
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
      rows.map((b) => ({
        time: b.time,
        value: b.volume,
        color: b.close >= b.open ? "#285747" : "#623b43",
      })),
    );
    const colors = ["#efc177", "#9c9ce8", "#69b4dd", "#d795c6", "#b8cfa1"];
    indicators.forEach((key, i) => {
      const series = chart.addSeries(LineSeries, {
        color: colors[i % 5],
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        title: key,
      });
      let ema = rows[0].close,
        volume = 0,
        total = 0;
      series.setData(
        rows.flatMap((b, index) => {
          const period = rows.slice(Math.max(0, index - 19), index + 1);
          const sma = period.reduce((v, x) => v + x.close, 0) / period.length;
          ema += ((b.close - ema) * 2) / 21;
          volume += b.volume;
          total += ((b.high + b.low + b.close) / 3) * b.volume;
          const std = Math.sqrt(
            period.reduce((v, x) => v + (x.close - sma) ** 2, 0) /
              period.length,
          );
          const value =
            key === "VWAP"
              ? total / volume
              : key === "EMA 20"
                ? ema
                : key === "SMA 20"
                  ? sma
                  : key === "BB upper"
                    ? sma + 2 * std
                    : sma - 2 * std;
          return index < 19 && key !== "VWAP" ? [] : [{ time: b.time, value }];
        }),
      );
    });
    const lookup = new Map(rows.map((b) => [Number(b.time), b]));
    let receiving = false;
    function mirror(e: Event) {
      if (!sync) return;
      const detail = (
        e as CustomEvent<{ origin: HTMLElement | null; time: number }>
      ).detail;
      if (detail.origin === container.current) return;
      const b = rows.findLast((r) => Number(r.time) <= detail.time);
      receiving = true;
      if (b) chart.setCrosshairPosition(b.close, b.time, priceSeries);
      else chart.clearCrosshairPosition();
      receiving = false;
    }
    window.addEventListener("meridian.crosshair", mirror);
    chart.subscribeCrosshairMove((p) => {
      setBar(lookup.get(Number(p.time)) || bars.at(-1) || null);
      if (sync && !receiving && p.sourceEvent)
        window.dispatchEvent(
          new CustomEvent("meridian.crosshair", {
            detail: { origin: container.current, time: Number(p.time) || 0 },
          }),
        );
    });
    chart.timeScale().fitContent();
    return () => {
      window.removeEventListener("meridian.crosshair", mirror);
      window.removeEventListener(clearEvent, clear);
      chart.remove();
    };
  }, [bars, line, indicators, quote.symbol, orders, stop, sync]);
  const up = quote.change >= 0;
  return (
    <section className="panel chart-panel" ref={panel}>
      <div className="panel-head">
        <h2>
          <ChartNoAxesCombined />
          Market chart
        </h2>
        <div className="head-actions">
          {onCompare && (
            <button
              className="iconbtn"
              title="Compare charts"
              onClick={onCompare}
            >
              <Columns2 />
            </button>
          )}
          <button
            className={"iconbtn " + (draw ? "pos" : "")}
            title="Draw a horizontal level"
            aria-pressed={draw}
            onClick={() => setDraw(!draw)}
          >
            <Minus />
          </button>
          <button
            className="iconbtn"
            title={line ? "Candlestick chart" : "Line chart"}
            onClick={() => setLine(!line)}
          >
            {line ? <ChartLine /> : <CandlestickChart />}
          </button>
          <i />
          <button
            className="iconbtn"
            aria-label="Toggle fullscreen chart"
            onClick={() => {
              if (full) void document.exitFullscreen();
              else void panel.current?.requestFullscreen();
            }}
          >
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>
      <div className="instrument">
        <button onClick={select} className="instrument-name">
          {quote.sector !== "Index" && <StockIcon symbol={quote.symbol}/>}{quote.sector === "Index" ? quote.name : quote.symbol}
          <ChevronDown size={14} />
        </button>
        <span className="tag">{quote.exchange}</span>
        <span className="muted instrument-kind">
          {quote.sector === "Index" ? "Index" : quote.sector}
        </span>
      </div>
      <div className="chart-quote">
        <strong>
          {quote.source === "Upstox V3" && <small className="pos">● </small>}
          {num(quote.price)}
        </strong>
        <span className={up ? "pos" : "neg"}>
          {signed(quote.change)} ({signed(quote.pct)}%)
        </span>
      </div>
      <div className="chart-tools">
        <div className="segments">
          {[1, 3, 5, 15, 30].map((m) => (
            <button
              className={m === minutes ? "selected" : ""}
              key={m}
              onClick={() => setMinutes(m)}
            >
              {m}m
            </button>
          ))}
        </div>
        <div className="popover-anchor">
          <button
            className={"indicator-btn " + (menu ? "pos" : "")}
            onClick={() => setMenu(!menu)}
          >
            <SlidersHorizontal size={13} />
            Indicators{indicators.length > 0 ? " · " + indicators.length : ""}
          </button>
          {menu && (
            <div className="pop small-pop">
              {["EMA 20", "SMA 20", "VWAP", "BB upper", "BB lower"].map((x) => (
                <button
                  key={x}
                  onClick={() =>
                    setIndicators(
                      indicators.includes(x)
                        ? indicators.filter((v) => v !== x)
                        : [...indicators, x],
                    )
                  }
                >
                  {x}
                  {indicators.includes(x) && <Check size={14} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="ohlc">
        {bar &&
          (["open", "high", "low", "close"] as const).map((k) => (
            <span key={k}>
              {k[0].toUpperCase()}{" "}
              <b className={bar.close >= bar.open ? "pos" : "neg"}>
                {num(bar[k])}
              </b>
            </span>
          ))}
      </div>
      <div className="chart-canvas" ref={container}>
        {error && <p className="error">{error}</p>}
      </div>
      {draw && (
        <div className="drawing-hint">
          Click the chart to set a price level.
          <button
            onClick={() => {
              window.dispatchEvent(new Event("meridian.clear." + quote.symbol));
              setDraw(false);
            }}
          >
            Clear level
          </button>
        </div>
      )}
      <div className="chart-foot">
        <span>
          <i className="dot amber" />
          {barSource || (error ? "Unavailable" : "Loading…")}
        </span>
        <span>
          {broker ? quote.freshness + " · " : ""}
          {broker && quote.asof
            ? new Date(quote.asof * 1000).toLocaleTimeString("en-GB", {
                timeZone: "Asia/Kolkata",
                hour12: false,
              })
            : clock(quote.asof)}{" "}
          IST <em>·</em> INR
        </span>
      </div>
    </section>
  );
}
