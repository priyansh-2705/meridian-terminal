import { NextRequest, NextResponse } from "next/server";

function text(v = "") {
  return v
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
const amount = (v = "") =>
  v && Number.isFinite(Number(v.replaceAll(",", "")))
    ? Number(v.replaceAll(",", ""))
    : null;
function series(h: string, id: string) {
  const body = h.split('id="' + id + '"')[1]?.split("</table>")[0] || "";
  const rows = Array.from(body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi), (m) =>
    Array.from(m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi), (c) =>
      text(c[1]),
    ),
  );
  const dates = rows[0] || [];
  const revenue = rows.find((r) =>
    /^(Sales|Revenue|Total Income|Income)\b/.test(r[0]),
  );
  const profit = rows.find((r) => /^Net Profit\b/.test(r[0]));
  const eps = rows.find((r) => /^EPS\b/.test(r[0]));
  return dates
    .map((date, i) => ({
      date,
      revenue: amount(revenue?.[i]),
      profit: amount(profit?.[i]),
      eps: amount(eps?.[i]),
    }))
    .filter(
      (r) =>
        /^[A-Za-z]{3} \d{4}$/.test(r.date) &&
        (r.revenue != null || r.profit != null),
    )
    .slice(-8);
}
async function profile(symbol: string) {
  for (const suffix of ["consolidated/", ""]) {
    const source =
      "https://www.screener.in/company/" +
      encodeURIComponent(symbol) +
      "/" +
      suffix;
    const res = await fetch(source, {
      next: { revalidate: 21600 },
      signal: AbortSignal.timeout(8500),
      redirect: "manual",
    });
    if (!res.ok) continue;
    const html = await res.text();
    const name = text(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
    const block = html.split('id="top-ratios"')[1]?.split("</ul>")[0];
    if (!block || !name) continue;
    const ratios: Record<string, string> = {};
    for (const match of block.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const k = text(
        match[1].match(/class="name"[^>]*>([\s\S]*?)<\/span>/)?.[1],
      );
      if (
        [
          "Market Cap",
          "Stock P/E",
          "Book Value",
          "Dividend Yield",
          "ROCE",
          "ROE",
          "Face Value",
          "Current Price",
        ].includes(k)
      )
        ratios[k] = text(match[1]).slice(k.length).trim();
    }
    const docs = html.split('id="documents"')[1]?.split("</ul>")[0] || "";
    const filings = Array.from(
      docs.matchAll(
        /<a\s+href="(https:\/\/(?:www\.)?bseindia\.com\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      ),
      (m) => ({
        title: text(m[2].split("<div")[0]),
        url: m[1].replaceAll("&amp;", "&"),
        date: m[2].match(/datetime="([0-9-]{10})/)?.[1],
      }),
    ).slice(0, 8);
    const yearly = series(html, "profit-loss");
    const price = amount(ratios["Current Price"]?.replace(/[₹ ]/g, ""));
    const book = amount(ratios["Book Value"]?.replace(/[₹ ]/g, ""));
    if (price && book && book > 0)
      ratios["Price / book"] = (price / book).toFixed(2);
    delete ratios["Current Price"];
    return {
      name,
      source,
      ratios,
      yearly,
      quarters: series(html, "quarters"),
      filings,
      basis: suffix ? "Consolidated" : "Standalone",
    };
  }
  throw Error();
}
async function news(symbol: string) {
  const url =
    "https://news.google.com/rss/search?q=" +
    encodeURIComponent(symbol + " NSE stock when:30d") +
    "&hl=en-IN&gl=IN&ceid=IN:en";
  const res = await fetch(url, {
    next: { revalidate: 900 },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw Error();
  const xml = await res.text();
  return Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/g), (m) => ({
    title: text(m[1].match(/<title>(.*?)<\/title>/)?.[1]),
    url: text(m[1].match(/<link>(.*?)<\/link>/)?.[1]),
    date: text(m[1].match(/<pubDate>(.*?)<\/pubDate>/)?.[1]),
  }))
    .filter((a) => a.title && a.url.startsWith("https://news.google.com/"))
    .slice(0, 10);
}
type Bar = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
async function chart(key: string, period: string) {
  const base = "https://api.upstox.com/v3/historical-candle/";
  const k = encodeURIComponent(key);
  const date = (d = 0) =>
    new Date(Date.now() + 19800000 - d * 86400000).toISOString().slice(0, 10);
  async function load(path: string, ttl: number) {
    const token = process.env.UPSTOX_ANALYTICS_TOKEN;
    const res = await fetch(base + path, {
      redirect: "error",
      headers: token ? { Authorization: "Bearer " + token } : {},
      signal: AbortSignal.timeout(12000),
      next: { revalidate: ttl },
    });
    if (!res.ok) throw Error();
    const rows: unknown[][] = (await res.json()).data?.candles ?? [];
    return rows
      .map(([t, o, h, l, c, v]) => ({
        time: String(t).slice(0, 19),
        open: Number(o),
        high: Number(h),
        low: Number(l),
        close: Number(c),
        volume: Number(v),
      }))
      .filter(
        (b) =>
          /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(b.time) &&
          [b.open, b.high, b.low, b.close].every(
            (x) => x > 0 && Number.isFinite(x),
          ) &&
          b.high >= b.low,
      );
  }
  let bars: Bar[];
  if (period === "1D" || period === "1W") {
    const n = period === "1D" ? 1 : 5;
    const recent = await load("intraday/" + k + "/minutes/" + n, 25).catch(
      () => [] as Bar[],
    );
    const past =
      recent.length && n === 1
        ? []
        : await load(k + "/minutes/" + n + "/" + date() + "/" + date(14), 900);
    bars = [...past, ...recent].filter(
      (b) => b.time.slice(11, 16) >= "09:15" && b.time.slice(11, 16) < "15:30",
    );
  } else if (period === "All") {
    bars = await load(k + "/months/1/" + date() + "/2000-01-01", 21600);
  } else bars = await load(k + "/days/1/" + date() + "/" + date(1825), 3600);
  const sorted = Array.from(
    new Map(bars.map((b) => [b.time, b])).values(),
  ).sort((a, b) => a.time.localeCompare(b.time));
  if (!sorted.length) throw Error();
  if (period === "1D" || period === "1W") {
    const days = Array.from(
      new Set(sorted.map((b) => b.time.slice(0, 10))),
    ).slice(period === "1D" ? -1 : -5);
    return sorted.filter((b) => days.includes(b.time.slice(0, 10)));
  }
  return sorted;
}
export async function GET(req: NextRequest) {
  const host = req.headers.get("host") || "";
  const isLoopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const hostname = host.toLowerCase().replace(/:\d+$/, "");
  const isTailscale =
    process.env.ALLOW_TAILSCALE === "1" &&
    !!hostname &&
    (hostname === process.env.TAILSCALE_IP ||
      hostname === process.env.MERIDIAN_HTTPS_HOST?.toLowerCase());
  if (
    (!isLoopback && !isTailscale) ||
    req.headers.get("sec-fetch-site") === "cross-site"
  )
    return new Response(null, { status: 403 });
  const p = req.nextUrl.searchParams,
    s = p.get("symbol") || "",
    part = p.get("part"),
    key = p.get("key") || "",
    range = p.get("range") || "";
  if (!/^[A-Z0-9][A-Z0-9&.-]{0,29}$/.test(s))
    return new Response(null, { status: 400 });
  try {
    if (part === "profile") return NextResponse.json(await profile(s));
    if (part === "news") return NextResponse.json(await news(s));
    if (
      part === "chart" &&
      (/^NSE_EQ\|[A-Z0-9]{12}$/.test(key) ||
        (range === "1D" &&
          [
            "NSE_INDEX|Nifty 50",
            "NSE_INDEX|Nifty Bank",
            "NSE_INDEX|India VIX",
            "BSE_INDEX|SENSEX",
          ].includes(key))) &&
      ["1D", "1W", "daily", "All"].includes(range)
    )
      return NextResponse.json(await chart(key, range));
    return new Response(null, { status: 400 });
  } catch {
    return NextResponse.json(
      { detail: "Data unavailable for this symbol." },
      { status: 503 },
    );
  }
}
