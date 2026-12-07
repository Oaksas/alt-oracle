import { fetchClosedKlines, fetchFuturesUniverse, fetchStockUniverse, mapPool, type StockTicker } from "../binance";
import { binanceFuturesUrl, categoryFor } from "../universe";
import { atrSeries } from "./series";
import { liveStatus } from "./status";
import { bestGain, stretchTags, type StretchIdea, type StretchResponse } from "./stretch-types";
import type { Candle, LiveStatus, Setup, TickerSnapshot } from "./types";

const DAILY_BARS = 500;
const HOUR_BARS = 120;

type Candidate = {
  symbol: string;
  base: string;
  kind: StretchIdea["kind"];
  market: StretchIdea["market"];
  category: StretchIdea["category"];
  markPrice: number;
  change24h: number;
  quoteVolume: number;
  fundingRate: number | null;
};

function gainFrom(candles: Candle[], barsAgo: number) {
  const last = candles[candles.length - 1]?.close;
  const prev = candles[candles.length - 1 - barsAgo]?.close;
  if (!(last > 0) || !(prev > 0)) return null;
  return ((last - prev) / prev) * 100;
}

function shortPlan(candles: Candle[], price: number, periodHigh: number): { setup: Setup | null; status: LiveStatus; signalTime: number } {
  const signalTime = candles.length ? candles[candles.length - 1].closeTime : Date.now();
  const atr = candles.length >= 20 ? atrSeries(candles, 14).at(-1) : null;
  const high = Math.max(periodHigh, price);
  if (!(high > 0)) return { setup: null, status: "wait", signalTime };
  // Short the top 8% under the high. That is the "at or near the high" zone.
  const entryHigh = high;
  const entryLow = high * 0.92;
  const entry = (entryLow + entryHigh) / 2;
  const stop = high + Math.max((atr ?? 0) * 0.5, high * 0.012);
  const risk = stop - entry;
  if (!(risk > 0) || risk / entry > 0.18) return { setup: null, status: "wait", signalTime };
  const tp1 = entry - 2 * risk;
  const tp2 = entry - 3.5 * risk;
  if (!(tp2 > 0)) return { setup: null, status: "wait", signalTime };
  const setup: Setup = {
    type: "extended",
    trigger: "Short while price is in the top 8% under the daily high. The stop sits above that high.",
    entryLow,
    entryHigh,
    entry,
    stop,
    tp1,
    tp2,
    riskPct: (risk / entry) * 100,
    roomR: null,
    invalidation: "A 1h close above the stop.",
    maxHoldHours: 72,
    entryWindowHours: 8,
  };
  return { setup, status: liveStatus("short", setup, price), signalTime };
}

function toCandidate(row: TickerSnapshot | StockTicker, kind: StretchIdea["kind"]): Candidate {
  return {
    symbol: row.symbol,
    base: row.base,
    kind,
    market: "market" in row ? row.market : null,
    category: kind === "stock" ? "stock" : categoryFor(row.base),
    markPrice: row.markPrice,
    change24h: row.priceChangePercent,
    quoteVolume: row.quoteVolume,
    fundingRate: row.fundingRate,
  };
}

function pickCandidates(crypto: TickerSnapshot[], stocks: StockTicker[]) {
  const cryptoRanked = crypto.filter((t) => t.quoteVolume >= 3_000_000).sort((a, b) => b.quoteVolume - a.quoteVolume);
  const cryptoPick = new Map<string, Candidate>();
  for (const row of cryptoRanked.slice(0, 60)) cryptoPick.set(row.symbol, toCandidate(row, "crypto"));
  for (const row of cryptoRanked.filter((t) => t.priceChangePercent >= 25).slice(0, 25)) cryptoPick.set(row.symbol, toCandidate(row, "crypto"));

  const stockRanked = [...stocks].sort((a, b) => b.quoteVolume - a.quoteVolume);
  const stockPick = new Map<string, Candidate>();
  for (const row of stockRanked.slice(0, 40)) stockPick.set(row.symbol, toCandidate(row, "stock"));
  for (const row of stocks.filter((t) => t.priceChangePercent >= 15)) stockPick.set(row.symbol, toCandidate(row, "stock"));
  return { crypto: [...cryptoPick.values()], stocks: [...stockPick.values()] };
}

/**
 * Names stretched enough to watch for a short-term pullback short:
 * within 8% of the loaded daily high, or up at least 50% over 7, 30, or 90 days.
 */
export async function scanStretch(): Promise<StretchResponse> {
  const warnings: string[] = [];
  const [crypto, stocks] = await Promise.all([fetchFuturesUniverse(), fetchStockUniverse()]);
  const picked = pickCandidates(crypto, stocks);
  const candidates = [...picked.crypto, ...picked.stocks];

  const daily = await mapPool(candidates, 8, async (row) => {
    try {
      const candles = await fetchClosedKlines(row.symbol, "1d", DAILY_BARS);
      return { row, candles };
    } catch {
      return null;
    }
  });
  const loaded = daily.filter((x): x is { row: Candidate; candles: Candle[] } => x != null && x.candles.length >= 8);
  if (loaded.length < candidates.length) warnings.push(`${candidates.length - loaded.length} names had no daily history and were skipped.`);

  const qualified = loaded.flatMap(({ row, candles }) => {
    const periodHigh = Math.max(...candles.map((c) => c.high));
    if (!(periodHigh > 0)) return [];
    const belowHighPct = ((periodHigh - row.markPrice) / periodHigh) * 100;
    const gain7d = gainFrom(candles, 7);
    const gain30d = gainFrom(candles, 30);
    const gain90d = gainFrom(candles, 90);
    const tags = stretchTags(belowHighPct, [gain7d, gain30d, gain90d]);
    if (!tags.length) return [];
    return [{ row, candles, periodHigh, belowHighPct, gain7d, gain30d, gain90d, tags }];
  });

  const withPlan = await mapPool(qualified, 6, async (item) => {
    let plan = shortPlan([], item.row.markPrice, item.periodHigh);
    try {
      const hourly = await fetchClosedKlines(item.row.symbol, "1h", HOUR_BARS);
      plan = shortPlan(hourly, item.row.markPrice, item.periodHigh);
    } catch {
      plan = shortPlan([], item.row.markPrice, item.periodHigh);
    }
    const signalTime = plan.signalTime || item.candles[item.candles.length - 1].closeTime;
    const idea: StretchIdea = {
      id: `stretch-${item.row.symbol}-${signalTime}`,
      symbol: item.row.symbol,
      base: item.row.base,
      kind: item.row.kind,
      market: item.row.market,
      category: item.row.category,
      markPrice: item.row.markPrice,
      change24h: item.row.change24h,
      quoteVolume: item.row.quoteVolume,
      fundingRate: item.row.fundingRate,
      binanceUrl: binanceFuturesUrl(item.row.symbol),
      periodHigh: item.periodHigh,
      belowHighPct: item.belowHighPct,
      historyBars: item.candles.length,
      sinceListing: item.candles.length < DAILY_BARS - 5,
      gain7d: item.gain7d,
      gain30d: item.gain30d,
      gain90d: item.gain90d,
      tags: item.tags,
      signalTime,
      setup: plan.setup,
      status: plan.status,
    };
    return idea;
  });

  const rank = (tags: StretchIdea["tags"]) => (tags.includes("up-400") ? 0 : tags.includes("up-200") ? 1 : tags.includes("up-50") ? 2 : 3);
  const actionable = (status: LiveStatus) => (status === "enter" ? 0 : status === "wait" ? 1 : status === "missed" ? 2 : 3);
  withPlan.sort((a, b) => actionable(a.status) - actionable(b.status) || rank(a.tags) - rank(b.tags) || bestGain(b) - bestGain(a) || a.belowHighPct - b.belowHighPct);

  return {
    generatedAt: new Date().toISOString(),
    scanned: { crypto: picked.crypto.length, stocks: picked.stocks.length },
    ideas: withPlan,
    warnings,
  };
}
