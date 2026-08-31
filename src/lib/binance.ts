import type { TickerSnapshot } from "./types";
import {
  MAJOR_EXCLUDES,
  STABLE_BASES,
  categoryFor,
  isLeveragedToken,
} from "./universe";

const BINANCE_BASES = [
  "https://data-api.binance.vision",
  "https://api.binance.com",
];

async function binanceGet<T>(path: string): Promise<T> {
  let lastError: Error | null = null;
  for (const base of BINANCE_BASES) {
    try {
      const res = await fetch(`${base}${path}`, {
        headers: { "User-Agent": "altcoin-signal-desk/1.0" },
        cache: "no-store",
      });
      if (!res.ok) {
        lastError = new Error(`${base} ${path} -> ${res.status}`);
        continue;
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error(`Binance request failed: ${path}`);
}

export type RawTicker = {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
};

export type Kline = {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export async function fetchTickers(): Promise<RawTicker[]> {
  return binanceGet<RawTicker[]>("/api/v3/ticker/24hr");
}

export async function fetchKlines(
  symbol: string,
  interval: "1h" | "1d",
  limit: number,
): Promise<Kline[]> {
  const raw = await binanceGet<(string | number)[][]>(
    `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
  );
  return raw.map((row) => ({
    openTime: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
}

export function parseUsdtTicker(raw: RawTicker): TickerSnapshot | null {
  if (!raw.symbol.endsWith("USDT")) return null;
  const base = raw.symbol.slice(0, -4);
  if (STABLE_BASES.has(base) || isLeveragedToken(base)) return null;
  const lastPrice = Number(raw.lastPrice);
  const quoteVolume = Number(raw.quoteVolume);
  if (!Number.isFinite(lastPrice) || lastPrice <= 0) return null;
  if (!Number.isFinite(quoteVolume)) return null;
  return {
    symbol: raw.symbol,
    base,
    quote: "USDT",
    lastPrice,
    priceChangePercent: Number(raw.priceChangePercent),
    highPrice: Number(raw.highPrice),
    lowPrice: Number(raw.lowPrice),
    volume: Number(raw.volume),
    quoteVolume,
    category: categoryFor(base),
  };
}

export function selectUniverse(tickers: TickerSnapshot[], size = 42) {
  const tradeable = tickers.filter((t) => !MAJOR_EXCLUDES.has(t.base));
  const memes = tradeable
    .filter((t) => t.category === "memecoin")
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
  const alts = tradeable
    .filter((t) => t.category === "altcoin")
    .sort((a, b) => b.quoteVolume - a.quoteVolume);

  const memeTake = Math.min(20, memes.length);
  const altTake = Math.min(size - memeTake, alts.length);
  const picked = [...memes.slice(0, memeTake), ...alts.slice(0, altTake)];
  const seen = new Set(picked.map((p) => p.symbol));

  if (picked.length < size) {
    for (const t of tradeable.sort((a, b) => b.quoteVolume - a.quoteVolume)) {
      if (seen.has(t.symbol)) continue;
      picked.push(t);
      seen.add(t.symbol);
      if (picked.length >= size) break;
    }
  }
  return picked;
}

export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

export function findTicker(tickers: TickerSnapshot[], base: string) {
  return tickers.find((t) => t.base === base) ?? null;
}
