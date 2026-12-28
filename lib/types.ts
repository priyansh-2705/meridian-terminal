export type Quote = {
  eligible?: boolean;
  symbol: string;
  name: string;
  sector: string;
  price: number;
  change: number;
  pct: number;
  spark: number[];
  exchange: string;
  source: string;
  asof: number;
  freshness: string;
  volume: number;
  rvol: number;
  rsi: number;
  macd: number;
  atr: number;
  volatility: number;
  ema: number;
  sma: number;
  vwap: number;
  upper: number;
  lower: number;
  support: number;
  resistance: number;
};
export type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
export type Setup = {
  symbol: string;
  score: number;
  bias: string;
  entry: number;
  stop: number;
  target: number;
  quantity: number;
  holding: string;
  condition: string;
  invalidation: string;
  uncertainty: string;
  factors: Record<string, number>;
};
export type Order = {
  id: string;
  symbol: string;
  side: string;
  kind: string;
  quantity: number;
  stop: number;
  trigger: number;
  fill?: number;
  status: string;
  reason?: string;
  submittedAt: number;
  filledAt?: number;
  fee?: number;
};
export type Portfolio = {
  cash: number;
  equity: number;
  capital: number;
  invested: number;
  unrealized: number;
  realized: number;
  drawdown: number;
  exposure: number;
  positions: {
    symbol: string;
    quantity: number;
    average: number;
    value: number;
    pnl: number;
    sector: string;
    price: number;
    stop: number;
  }[];
};
export type Risk = {
  kill: boolean;
  perTrade: number;
  perStock: number;
  portfolio: number;
  sector: number;
  dailyLoss: number;
  drawdown: number;
};
export type Preset = {
  name: string;
  field:
    | "pct"
    | "rvol"
    | "price"
    | "rsi"
    | "macd"
    | "volume"
    | "atr"
    | "volatility"
    | "vwap"
    | "sma";
  direction: "Above" | "Below";
  value: number;
  sector: string;
};
export type Article = {
  financial_context?: {
    amount_inr: number;
    basis: string;
    basis_inr: number;
    basis_asof: string;
    source_url: string;
  } | null;
  symbol: string | null;
  title: string;
  body: string;
  source: string;
  published: string;
  url: string;
  analysis: null | {
    category: string;
    sentiment: string;
    reasoning: string;
    uncertainty: string;
    materiality: string;
    evidence: string;
    duration: string;
  };
};
export type Snapshot = {
  replay?: boolean;
  feedError?: string | null;
  revision: number;
  performance: {
    time: number;
    equity: number;
    pnl: number;
    benchmark: number;
    capital: number;
  }[];
  asof: number;
  cursor: number;
  last: number;
  source: string;
  freshness: string;
  quotes: Quote[];
  portfolio: Portfolio;
  opportunities: Setup[];
  watchlist: string[];
  layout: { sectors: boolean; feed: boolean };
  risk: Risk;
  orders: Order[];
  alerts: {
    id: string;
    symbol: string;
    field: string;
    direction: string;
    value: number;
    fired: boolean;
    at?: number;
  }[];
  presets: Preset[];
  strategies: string[];
  journal: { text: string; at: number }[];
  articles: Article[];
  connections: {
    ai: boolean;
    kite: boolean;
    news: boolean;
    groww: boolean;
    upstox: boolean;
  };
};
export const num = (n: number, d = 2) =>
  n.toLocaleString("en-IN", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
export const signed = (n: number, d = 2) => (n >= 0 ? "+" : "") + num(n, d);
export const money = (n: number) => "₹" + num(n);
export const clock = (s: number) =>
  !s
    ? "—"
    : new Date(s * 1000).toLocaleTimeString("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
      });
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok)
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : Array.isArray(data.detail)
          ? data.detail.map((v: { msg: string }) => v.msg).join(", ")
          : "Request failed",
    );
  return data;
}
export type Action = (
  path: string,
  body: unknown,
  message?: string,
) => Promise<boolean>;
