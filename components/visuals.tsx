"use client";
import {
  Activity,
  Building2,
  CarFront,
  ChartNoAxesCombined,
  Cpu,
  Fuel,
  Hammer,
  Landmark,
  Layers3,
  Pill,
  RadioTower,
  ShoppingBasket,
} from "lucide-react";
import { useId } from "react";
import type { Quote } from "../lib/types";

export function Spark({
  values,
  times,
  positive = true,
  fill = false,
}: {
  values: number[];
  times?: number[];
  positive?: boolean;
  fill?: boolean;
}) {
  const id = useId().replaceAll(":", "");
  const min = Math.min(...values),
    range = Math.max(...values) - min || 1;
  const points = values.map((x, i) => [
    times
      ? ((times[i] - times[0]) * 120) /
        (times[times.length - 1] - times[0] || 1)
      : (i * 120) / (values.length - 1 || 1),
    34 - ((x - min) / range) * 29,
  ]);
  const path = points
    .map(([x, y], i) => (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1))
    .join(" ");
  const color = positive ? "#51d8a4" : "#f07882";
  return (
    <svg
      className="spark"
      viewBox="0 0 120 39"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".23" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={path + " L120 39 L0 39 Z"} fill={"url(#" + id + ")"} />}
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth="1.65"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
      />
    </svg>
  );
}
export function Mark() {
  return <span aria-hidden="true" className="brandmark" />;
}
export function Wordmark() {
  return (
    <svg className="meridian-type" viewBox="0 0 151 30" fill="currentColor" role="img" aria-label="Meridian">
      <path d="M1 28V3h5l9 16.4L24 3h5v25h-4.6V10.8l-8 14.4h-2.9L5.6 10.8V28Z"/>
      <path fillRule="evenodd" d="M51.6 20H37c.6 3.1 2.7 4.8 6 4.8 2.1 0 3.9-.7 5.4-2.3l2.6 2.6c-2 2.3-4.7 3.4-8.1 3.4-6.1 0-10.5-4-10.5-10.1 0-5.9 4.2-10.1 9.9-10.1 6.3 0 10 4.7 9.3 11.7ZM37 16.8h10.3c-.4-3-2.1-4.8-5.1-4.8-2.8 0-4.7 1.8-5.2 4.8Z"/>
      <path d="M55 28V8.8h4.3v3.5c1.3-2.7 3.7-4 7.1-3.9v4.5c-4.3-.4-6.9 1.7-6.9 6.2V28Z"/>
      <path d="M69.4 8.8h4.5V28h-4.5zm31.7 0h4.5V28h-4.5z"/>
      <circle cx="71.65" cy="3.1" r="2.65"/><circle cx="103.35" cy="3.1" r="2.65"/>
      <path fillRule="evenodd" d="M93 1h4.5v27h-4.4v-2.6c-1.6 2.1-3.8 3.1-6.6 3.1-5.4 0-9.4-4.2-9.4-10.1 0-6 4-10.1 9.4-10.1 2.7 0 5 1 6.5 3Zm-5.6 11.3c-3.4 0-5.7 2.5-5.7 6.1s2.3 6.1 5.7 6.1 5.7-2.5 5.7-6.1-2.3-6.1-5.7-6.1Z"/>
      <path fillRule="evenodd" d="M124.7 8.8h4.5V28h-4.4v-2.6c-1.6 2.1-3.8 3.1-6.6 3.1-5.4 0-9.4-4.2-9.4-10.1 0-6 4-10.1 9.4-10.1 2.7 0 5 1 6.5 3Zm-5.6 3.5c-3.4 0-5.7 2.5-5.7 6.1s2.3 6.1 5.7 6.1 5.7-2.5 5.7-6.1-2.3-6.1-5.7-6.1Z"/>
      <path d="M133.2 28V8.8h4.4v2.7c1.5-2.1 3.6-3.2 6.3-3.2 4.7 0 7.1 3.1 7.1 8.2V28h-4.5V17.3c0-3.3-1.4-5-4.1-5-2.9 0-4.7 2-4.7 5.4V28Z"/>
    </svg>
  );
}
const idxIcons = [ChartNoAxesCombined, Building2, Landmark, Activity];
export function IndexIcon({ i }: { i: number }) {
  const Icon = idxIcons[i] || Activity;
  return (
    <span className={"index-icon idx" + i}>
      <Icon size={15} strokeWidth={1.8} />
    </span>
  );
}
const sectors: Record<string, typeof Cpu> = {
  Technology: Cpu,
  Banking: Landmark,
  Energy: Fuel,
  Automobile: CarFront,
  Telecom: RadioTower,
  Industrials: Hammer,
  Healthcare: Pill,
  Consumer: ShoppingBasket,
};
export function SectorIcon({ name }: { name: string }) {
  const Icon = sectors[name] || Layers3;
  return <Icon size={14} />;
}
export function sectorRows(quotes: Quote[]) {
  const map = new Map<string, number[]>();
  quotes
    .filter((q) => q.sector !== "Index")
    .forEach((q) => {
      map.set(q.sector, [...(map.get(q.sector) || []), q.pct]);
    });
  return [...map]
    .map(([name, v]) => ({
      name,
      pct: v.reduce((a, b) => a + b, 0) / v.length,
      count: v.length,
    }))
    .sort((a, b) => b.pct - a.pct);
}
