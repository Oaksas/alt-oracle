import { INTERVAL_MS } from "./engine/config";
import type { Candle, Derivatives, Interval, TickerSnapshot } from "./engine/types";
import { COMMODITY_BACKED, STABLE_BASES, categoryFor, isLeveragedToken, stripContractMultiplier } from "./universe";

// fapi.binance.com is geo-blocked from some hosts; www.binance.com proxies the same USDT-M API.
const FUTURES_BASES = ["https://www.binance.com", "https://fapi.binance.com"];

export class BinanceError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

let backoffUntil = 0;

export async function futuresGet<T>(path: string): Promise<T> {
  if (Date.now() < backoffUntil) {
    throw new BinanceError(`Binance rate limit cooldown, retry in ${Math.ceil((backoffUntil - Date.now()) / 1000)}s`, 429);
  }
  let lastError: Error | null = null;
  for (const base of FUTURES_BASES) {
    try {
      const res = await fetch(`${base}${path}`, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; alt-oracle/2.0)", Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 429 || res.status === 418) {
        const retry = Number(res.headers.get("retry-after")) || 30;
        backoffUntil = Date.now() + retry * 1000;
        throw new BinanceError(`Binance rate limited (${res.status})`, 429);
      }
      if (!res.ok) {
        lastError = new BinanceError(`${path} -> ${res.status}`, res.status);
        continue;
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof BinanceError && err.status === 429) throw err;
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error(`Binance Futures request failed: ${path}`);
}

type CacheEntry<T> = { value: T; expires: number; pending?: Promise<T> };
const g = globalThis as unknown as { __altOracleCache?: Map<string, CacheEntry<unknown>> };
const cache = (g.__altOracleCache ??= new Map());

export function bustCache(key: string) {
  cache.delete(key);
}

/** Memoize an async loader until `expiresAt(value)`; concurrent callers share one request. */
export async function cached<T>(key: string, load: () => Promise<T>, expiresAt: (value: T) => number): Promise<T> {
  const hit = cache.get(key) as CacheEntry<T> | undefined;
  const now = Date.now();
  if (hit?.pending) return hit.pending;
  if (hit && hit.expires > now) return hit.value;
  const pending = load().then(
    (value) => {
      cache.set(key, { value, expires: expiresAt(value) });
      return value;
    },
    (err) => {
      if (hit) cache.set(key, hit);
      else cache.delete(key);
      throw err;
    },
  );
  cache.set(key, { value: hit?.value as T, expires: 0, pending });
  return pending;
}

function parseCandle(row: (string | number)[]): Candle {
  return {
    openTime: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    closeTime: Number(row[6]),
    quoteVolume: Number(row[7]),
    takerBuyVolume: Number(row[9]),
  };
}

/**
 * Closed candles only (the forming bar is dropped so nothing repaints).
 * Cached until the next candle closes, so rescans inside a bar are free.
 */
export function fetchClosedKlines(symbol: string, interval: Interval, limit: number): Promise<Candle[]> {
  return cached(
    `k:${symbol}:${interval}:${limit}`,
    async () => {
      const raw = await futuresGet<(string | number)[][]>(
        `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${Math.min(1500, limit + 1)}`,
      );
      const now = Date.now();
      return raw.map(parseCandle).filter((c) => c.closeTime < now);
    },
    (candles) => {
      const last = candles[candles.length - 1];
      const next = last ? last.closeTime + INTERVAL_MS[interval] : Date.now() + 60_000;
      return Math.max(Date.now() + 5_000, next + 3_000);
    },
  );
}

/** Raw klines from `startTime`, including the forming bar. Used to resolve tracked trades. */
export async function fetchKlinesSince(symbol: string, interval: Interval, startTime: number): Promise<Candle[]> {
  const raw = await futuresGet<(string | number)[][]>(
    `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&startTime=${startTime}&limit=1500`,
  );
  return raw.map(parseCandle);
}

type ExchangeSymbol = {
  symbol: string;
  contractType: string;
  status: string;
  baseAsset: string;
  quoteAsset: string;
  marginAsset: string;
  underlyingType?: string;
  underlyingSubType?: string[];
};
type ExchangeInfo = { symbols: ExchangeSymbol[] };
type RawTicker = { symbol: string; lastPrice: string; priceChangePercent: string; quoteVolume: string };
type Premium = { symbol: string; lastFundingRate: string; markPrice: string };

export type EquityMarket = "US" | "HK" | "KR" | "TW" | "CN";

const EQUITY_MARKET: Record<string, EquityMarket> = {
  EQUITY: "US",
  HK_EQUITY: "HK",
  KR_EQUITY: "KR",
  TW_EQUITY: "TW",
  CN_EQUITY: "CN",
};

const listedUsdt = () =>
  cached(
    "exchangeInfo:v2",
    async () => {
      const info = await futuresGet<ExchangeInfo>("/fapi/v1/exchangeInfo");
      return info.symbols.filter((s) => s.status === "TRADING" && s.quoteAsset === "USDT" && s.marginAsset === "USDT");
    },
    () => Date.now() + 30 * 60_000,
  );

function isCryptoPerp(s: ExchangeSymbol) {
  return (
    s.contractType === "PERPETUAL" &&
    (s.underlyingType ?? "COIN") === "COIN" &&
    !(s.underlyingSubType ?? []).includes("TradFi") &&
    !COMMODITY_BACKED.has(s.baseAsset)
  );
}

function isStockPerp(s: ExchangeSymbol) {
  return s.contractType === "TRADIFI_PERPETUAL" && (s.underlyingType ?? "") in EQUITY_MARKET;
}

const perpSymbols = async () => (await listedUsdt()).filter(isCryptoPerp).map((s) => s.symbol);

export function fetchPremium(): Promise<Premium[]> {
  return cached("premium", () => futuresGet<Premium[]>("/fapi/v1/premiumIndex"), () => Date.now() + 2_500);
}

type QuoteRow = {
  symbol: string;
  base: string;
  lastPrice: number;
  markPrice: number;
  priceChangePercent: number;
  quoteVolume: number;
  fundingRate: number | null;
};

async function quoteRows(symbols: Set<string>): Promise<QuoteRow[]> {
  const [tickers, premium] = await Promise.all([futuresGet<RawTicker[]>("/fapi/v1/ticker/24hr"), fetchPremium()]);
  const prem = new Map(premium.map((p) => [p.symbol, p] as const));
  const out: QuoteRow[] = [];
  for (const raw of tickers) {
    if (!symbols.has(raw.symbol) || !/^[A-Z0-9]+USDT$/.test(raw.symbol)) continue;
    const base = raw.symbol.slice(0, -4);
    if (STABLE_BASES.has(base) || isLeveragedToken(base)) continue;
    const lastPrice = Number(raw.lastPrice);
    const quoteVolume = Number(raw.quoteVolume);
    if (!(lastPrice > 0) || !Number.isFinite(quoteVolume)) continue;
    const p = prem.get(raw.symbol);
    const rate = p ? Number(p.lastFundingRate) : NaN;
    const mark = p ? Number(p.markPrice) : NaN;
    out.push({
      symbol: raw.symbol,
      base,
      lastPrice,
      markPrice: mark > 0 ? mark : lastPrice,
      priceChangePercent: Number(raw.priceChangePercent),
      quoteVolume,
      fundingRate: Number.isFinite(rate) ? rate : null,
    });
  }
  return out;
}

/** Crypto USDT-M perpetuals with 24h stats, mark price and current funding. */
export function fetchFuturesUniverse(): Promise<TickerSnapshot[]> {
  return cached(
    "universe",
    async () => {
      const rows = await quoteRows(new Set(await perpSymbols()));
      return rows.map((row) => ({ ...row, category: categoryFor(row.base) }));
    },
    () => Date.now() + 15_000,
  );
}

export type StockTicker = QuoteRow & { market: EquityMarket };

/** Equity perpetuals (US, Hong Kong, Korea, Taiwan, China). Commodities and FX are left out. */
export function fetchStockUniverse(): Promise<StockTicker[]> {
  return cached(
    "universe:stocks",
    async () => {
      const listed = await listedUsdt();
      const market = new Map(listed.filter(isStockPerp).map((s) => [s.symbol, EQUITY_MARKET[s.underlyingType ?? ""]] as const));
      const rows = await quoteRows(new Set(market.keys()));
      return rows.flatMap((row) => {
        const venue = market.get(row.symbol);
        return venue ? [{ ...row, market: venue }] : [];
      });
    },
    () => Date.now() + 15_000,
  );
}

type OiHist = { sumOpenInterest: string; timestamp: number };
type LsRatio = { longAccount: string; timestamp: number };
type Depth = { bids: [string, string][]; asks: [string, string][] };

/** Open interest change, account long/short ratio and top-of-book stats. Cached for 5 minutes. */
export function fetchDerivatives(symbol: string): Promise<Derivatives> {
  return cached(
    `d:${symbol}`,
    async () => {
      const [oi, ls, depth] = await Promise.allSettled([
        futuresGet<OiHist[]>(`/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=25`),
        futuresGet<LsRatio[]>(`/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=1h&limit=1`),
        futuresGet<Depth>(`/fapi/v1/depth?symbol=${symbol}&limit=20`),
      ]);
      const d: Derivatives = { oiChange4h: null, oiChange24h: null, longAccount: null, bookImbalance: null, spreadBps: null };
      if (oi.status === "fulfilled" && oi.value.length >= 5) {
        const v = oi.value.map((x) => Number(x.sumOpenInterest));
        const last = v[v.length - 1];
        const at = (n: number) => v[Math.max(0, v.length - 1 - n)];
        if (at(4) > 0) d.oiChange4h = ((last - at(4)) / at(4)) * 100;
        if (at(24) > 0) d.oiChange24h = ((last - at(24)) / at(24)) * 100;
      }
      if (ls.status === "fulfilled" && ls.value.length) {
        const la = Number(ls.value[ls.value.length - 1].longAccount);
        if (Number.isFinite(la)) d.longAccount = la;
      }
      if (depth.status === "fulfilled" && depth.value.bids.length && depth.value.asks.length) {
        const bids = depth.value.bids.map(([p, q]) => [Number(p), Number(q)] as const);
        const asks = depth.value.asks.map(([p, q]) => [Number(p), Number(q)] as const);
        const bestBid = bids[0][0];
        const bestAsk = asks[0][0];
        const mid = (bestBid + bestAsk) / 2;
        const band = mid * 0.005;
        const bidVal = bids.filter(([p]) => p >= mid - band).reduce((s, [p, q]) => s + p * q, 0);
        const askVal = asks.filter(([p]) => p <= mid + band).reduce((s, [p, q]) => s + p * q, 0);
        if (bidVal + askVal > 0) d.bookImbalance = (bidVal - askVal) / (bidVal + askVal);
        d.spreadBps = ((bestAsk - bestBid) / mid) * 10_000;
      }
      return d;
    },
    () => Date.now() + 5 * 60_000,
  );
}

export type FundingPoint = { time: number; rate: number };

export function fetchFundingHistory(symbol: string): Promise<FundingPoint[]> {
  return cached(
    `f:${symbol}`,
    async () => {
      const raw = await futuresGet<{ fundingTime: number; fundingRate: string }[]>(
        `/fapi/v1/fundingRate?symbol=${symbol}&limit=1000`,
      );
      return raw.map((r) => ({ time: Number(r.fundingTime), rate: Number(r.fundingRate) }));
    },
    () => Date.now() + 60 * 60_000,
  );
}

export async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

export function normalizePairQuery(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function resolveFuturesPair(tickers: TickerSnapshot[], query: string) {
  const q = normalizePairQuery(query);
  if (!q) return null;
  const symbol = q.endsWith("USDT") ? q : `${q}USDT`;
  const base = symbol.slice(0, -4);
  const exact = tickers.find((t) => t.symbol === symbol) ?? tickers.find((t) => t.base === base);
  if (exact) return exact;
  const byVolume = (a: TickerSnapshot, b: TickerSnapshot) => b.quoteVolume - a.quoteVolume;
  const underlying = tickers.filter((t) => stripContractMultiplier(t.base) === base).sort(byVolume);
  if (underlying[0]) return underlying[0];
  if (base.length < 3) return null;
  return (
    tickers
      .filter((t) => t.base.includes(base) || stripContractMultiplier(t.base).includes(base))
      .sort(byVolume)[0] ?? null
  );
}
