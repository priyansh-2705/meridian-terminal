import universe from "./overviewKeys.json";
type RecordItem = {
  data: Promise<unknown>;
  expires: number;
  resolved?: unknown;
};
const store = new Map<string, RecordItem>();
const keys = new Map(Object.entries(universe));
export const instrument = (symbol: string) => keys.get(symbol);
export const chartUrl = (symbol: string, key: string, range: string) =>
  "/api/equity?symbol=" +
  encodeURIComponent(symbol) +
  "&part=chart&key=" +
  encodeURIComponent(key) +
  "&range=" +
  range;
export function cached<T>(url: string): T | undefined {
  const hit = store.get(url);
  if (hit && hit.expires > Date.now()) return hit.resolved as T;
}
export function loadMarket<T>(url: string, force = false): Promise<T> {
  const hit = store.get(url);
  if (hit && (!hit.resolved || (!force && hit.expires > Date.now())))
    return hit.data as Promise<T>;
  const ttl =
    url.includes("range=daily") || url.includes("range=All")
      ? 1800000
      : url.includes("part=profile")
        ? 3600000
        : url.includes("part=news")
          ? 300000
          : url.includes("part=chart")
            ? 25000
            : 10000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 26000);
  const data = fetch(url, { signal: controller.signal, cache: "no-store" })
    .then(async (res) => {
      if (!res.ok)
        throw Error(
          res.status === 401
            ? "Refresh the Upstox token in Connections."
            : "Market data unavailable. Retry shortly.",
        );
      const value = await res.json();
      if (value?.instrumentKey && value?.symbol)
        keys.set(value.symbol, value.instrumentKey);
      item.resolved = value;
      item.expires = Date.now() + ttl;
      return value;
    })
    .catch((e) => {
      if (store.get(url) === item) store.delete(url);
      throw e;
    })
    .finally(() => clearTimeout(timeout));
  const item: RecordItem = { data, expires: Infinity };
  store.set(url, item);
  if (store.size > 160) store.delete(store.keys().next().value!);
  return data;
}
