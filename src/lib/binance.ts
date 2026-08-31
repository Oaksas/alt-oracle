import type { TickerSnapshot } from "./types";
import {
  MAJOR_EXCLUDES,
  STABLE_BASES,
  categoryFor,
  isLeveragedToken,
  stripContractMultiplier,
} from "./universe";

const FUTURES_BASES = [
  "https://www.binance.com",
  "https://fapi.binance.com",
];

async function futuresGet<T>(path: string): Promise<T> {
  let lastError: Error | null = null;
  for (const base of FUTURES_BASES) {
    try {
      const res = await fetch(`${base}${path}`, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; altcoin-signal-desk/1.0; +https://binance.com)",
          Accept: "application/json",
        },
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
  throw lastError ?? new Error(`Binance Futures request failed: ${path}`);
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

type ExchangeInfo = {
  symbols: {
    symbol: string;
    pair: string;
    contractType: string;
    status: string;
    baseAsset: string;
    quoteAsset: string;
    marginAsset: string;
  }[];
};

type Premium = {
  symbol: string;
  lastFundingRate: string;
  markPrice: string;
};

export async function fetchKlines(
  symbol: string,
  interval: "1h" | "1d",
  limit: number,
): Promise<Kline[]> {
  const raw = await futuresGet<(string | number)[][]>(
    `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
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

export async function fetchFuturesUniverse(): Promise<TickerSnapshot[]> {
  const [info, tickers, premium] = await Promise.all([
    futuresGet<ExchangeInfo>("/fapi/v1/exchangeInfo"),
    futuresGet<RawTicker[]>("/fapi/v1/ticker/24hr"),
    futuresGet<Premium[]>("/fapi/v1/premiumIndex"),
  ]);

  const perps = new Set(
    info.symbols
      .filter(
        (s) =>
          s.contractType === "PERPETUAL" &&
          s.status === "TRADING" &&
          s.quoteAsset === "USDT" &&
          s.marginAsset === "USDT",
      )
      .map((s) => s.symbol),
  );

  const funding = new Map(
    premium.map((p) => [p.symbol, Number(p.lastFundingRate)] as const),
  );

  const snapshots: TickerSnapshot[] = [];
  for (const raw of tickers) {
    if (!perps.has(raw.symbol)) continue;
    if (!raw.symbol.endsWith("USDT")) continue;
    if (!/^[A-Z0-9]+USDT$/.test(raw.symbol)) continue;
    const base = raw.symbol.slice(0, -4);
    if (STABLE_BASES.has(base) || isLeveragedToken(base)) continue;
    const lastPrice = Number(raw.lastPrice);
    const quoteVolume = Number(raw.quoteVolume);
    if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;
    if (!Number.isFinite(quoteVolume)) continue;
    const rate = funding.get(raw.symbol);
    snapshots.push({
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
      fundingRate: Number.isFinite(rate) ? (rate as number) : null,
    });
  }
  return snapshots;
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

export function normalizePairQuery(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function resolveFuturesPair(tickers: TickerSnapshot[], query: string) {
  const q = normalizePairQuery(query);
  if (!q) return null;
  const symbol = q.endsWith("USDT") ? q : `${q}USDT`;
  const base = symbol.slice(0, -4);

  const exact = tickers.find((t) => t.symbol === symbol);
  if (exact) return exact;

  const byBase = tickers.find((t) => t.base === base);
  if (byBase) return byBase;

  const byUnderlying = tickers
    .filter((t) => stripContractMultiplier(t.base) === base)
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
  if (byUnderlying[0]) return byUnderlying[0];

  if (base.length < 3) return null;
  const fuzzy = tickers
    .filter(
      (t) =>
        t.base.includes(base) ||
        stripContractMultiplier(t.base).includes(base),
    )
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
  return fuzzy[0] ?? null;
}
