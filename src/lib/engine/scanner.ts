import {
  BinanceError,
  fetchClosedKlines,
  fetchDerivatives,
  fetchFuturesUniverse,
  mapPool,
  resolveFuturesPair,
} from "../binance";
import { newsForTicker, newsScore, scrapeNews } from "../news";
import { MAJOR_EXCLUDES, binanceFuturesUrl } from "../universe";
import { HORIZONS, INTERVAL_MS, MIN_QUOTE_VOLUME, STRATEGY_VERSION } from "./config";
import { getPolicy } from "./policy";
import { evaluate, regimeFrom, type EvalContext } from "./evaluate";
import { buildFrame, featuresAt, type Frame } from "./frame";
import type {
  Derivatives,
  Evaluation,
  Horizon,
  Interval,
  NewsItem,
  PairResponse,
  Regime,
  ScanResponse,
  Side,
  Signal,
  TickerSnapshot,
} from "./types";

const LIVE_LIMITS: Record<Exclude<Interval, "15m">, number> = { "1h": 220, "4h": 220, "1d": 210 };
const SCAN_SIZE = 80;
const DERIV_SHORTLIST = 18;
const HORIZON_LIST: Horizon[] = ["short", "swing"];
const SIDES: Side[] = ["long", "short"];

type Frames = Record<"1h" | "4h" | "1d", Frame>;

async function loadFrames(symbol: string): Promise<Frames> {
  const [h1, h4, d1] = await Promise.all([
    fetchClosedKlines(symbol, "1h", LIVE_LIMITS["1h"]),
    fetchClosedKlines(symbol, "4h", LIVE_LIMITS["4h"]),
    fetchClosedKlines(symbol, "1d", LIVE_LIMITS["1d"]),
  ]);
  return { "1h": buildFrame(h1, "1h"), "4h": buildFrame(h4, "4h"), "1d": buildFrame(d1, "1d") };
}

const last = (f: Frame) => f.candles.length - 1;

function marketRegime(btc: Frames | null, breadth: Record<Horizon, number | null>): Record<Horizon, Regime> {
  const out = {} as Record<Horizon, Regime>;
  for (const h of HORIZON_LIST) {
    const cfg = HORIZONS[h];
    out[h] = btc
      ? regimeFrom(featuresAt(btc[cfg.high], last(btc[cfg.high])), featuresAt(btc[cfg.mid], last(btc[cfg.mid])), breadth[h])
      : { label: "neutral", btcTrend: 0, breadth: breadth[h] };
  }
  return out;
}

type Ctx = {
  ticker: TickerSnapshot;
  frames: Frames;
  horizon: Horizon;
  side: Side;
  regime: Regime;
  deriv: Derivatives | null;
  newsPoints: number;
  rsRank: number | null;
  explain: boolean;
};

function evalLive(c: Ctx): Evaluation | null {
  const cfg = HORIZONS[c.horizon];
  const high = c.frames[cfg.high];
  const mid = c.frames[cfg.mid];
  const ctx: EvalContext = {
    horizon: c.horizon,
    side: c.side,
    high,
    hiIdx: last(high),
    mid,
    midIdx: last(mid),
    livePrice: c.ticker.markPrice,
    quoteVolume24h: c.ticker.quoteVolume,
    fundingRate: c.ticker.fundingRate,
    deriv: c.deriv,
    regime: c.regime,
    newsPoints: c.newsPoints,
    rsRank: c.rsRank,
    minQuoteVolume: MIN_QUOTE_VOLUME,
    now: Date.now(),
    explain: c.explain,
  };
  return evaluate(ctx);
}

function toSignal(c: Ctx, ev: Evaluation, news: NewsItem[]): Signal {
  const cfg = HORIZONS[c.horizon];
  const mid = c.frames[cfg.mid];
  const barTime = mid.candles[last(mid)].closeTime;
  return {
    ...ev,
    id: `${c.ticker.symbol}-${c.horizon}-${c.side}-${barTime}`,
    symbol: c.ticker.symbol,
    base: c.ticker.base,
    category: c.ticker.category,
    livePrice: c.ticker.markPrice,
    change24h: c.ticker.priceChangePercent,
    quoteVolume: c.ticker.quoteVolume,
    fundingRate: c.ticker.fundingRate,
    signalBarTime: barTime,
    timeframes: { high: cfg.high, mid: cfg.mid },
    derivatives: c.deriv,
    news: newsForTicker(news, c.ticker.base),
    binanceUrl: binanceFuturesUrl(c.ticker.symbol),
  };
}

const tierRank = { high: 0, watch: 1, none: 2 } as const;
export const bySetupQuality = (a: Evaluation, b: Evaluation) =>
  tierRank[a.tier] - tierRank[b.tier] || b.score - a.score;

const nextClose = (ms: number, now: number) => Math.ceil((now + 1) / ms) * ms;

const g = globalThis as unknown as { __altOracleRegime?: Record<Horizon, Regime>; __altOracleRs?: Map<string, number> };

export async function scanMarket(): Promise<ScanResponse> {
  const warnings: string[] = [];
  const tickers = await fetchFuturesUniverse();
  const eligible = tickers
    .filter((t) => !MAJOR_EXCLUDES.has(t.base) && t.quoteVolume >= MIN_QUOTE_VOLUME)
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
  const picked = eligible.slice(0, SCAN_SIZE);
  const btcTicker = tickers.find((t) => t.symbol === "BTCUSDT") ?? null;

  const [btcFrames, loaded, news] = await Promise.all([
    loadFrames("BTCUSDT").catch(() => null),
    mapPool(picked, 12, async (t) => {
      try {
        return { ticker: t, frames: await loadFrames(t.symbol) };
      } catch (err) {
        if (err instanceof BinanceError && err.status === 429) throw err;
        return null;
      }
    }),
    scrapeNews(tickers.map((t) => t.base)).catch(() => [] as NewsItem[]),
  ]);
  if (!btcFrames) warnings.push("BTC data unavailable — market regime set to neutral.");
  const rows = loaded.filter((x): x is { ticker: TickerSnapshot; frames: Frames } => x != null);
  if (rows.length < picked.length) warnings.push(`${picked.length - rows.length} pairs failed to load and were skipped.`);
  if (!news.length) warnings.push("News feeds unreachable — news overlay disabled.");
  const learned = getPolicy();
  if (learned.updatedAt) warnings.push(`Learner ${new Date(learned.updatedAt).toLocaleString()}: ${learned.notes[0] ?? "overlay on"}.`);

  const breadth = {} as Record<Horizon, number | null>;
  for (const h of HORIZON_LIST) {
    const tf = HORIZONS[h].high;
    let up = 0;
    let n = 0;
    for (const r of rows) {
      const f = featuresAt(r.frames[tf], last(r.frames[tf]));
      if (!f) continue;
      n++;
      if (f.close > f.ema50) up++;
    }
    breadth[h] = n ? up / n : null;
  }
  const regime = marketRegime(btcFrames, breadth);

  const weekly = rows
    .map((r) => {
      const c = r.frames["1d"].candles;
      return [r.ticker.symbol, c.length > 8 ? c[c.length - 1].close / c[c.length - 8].close - 1 : null] as const;
    })
    .filter((x): x is readonly [string, number] => x[1] != null)
    .sort((a, b) => a[1] - b[1]);
  const rs = new Map(weekly.map(([sym], i) => [sym, weekly.length > 1 ? i / (weekly.length - 1) : 0.5]));
  g.__altOracleRs = rs;
  g.__altOracleRegime = regime;

  type Cand = { row: (typeof rows)[number]; horizon: Horizon; side: Side; score: number };
  const cands: Cand[] = [];
  for (const row of rows) {
    const newsPoints = newsScore(news, row.ticker.base) / 4;
    for (const horizon of HORIZON_LIST) {
      for (const side of SIDES) {
        const ev = evalLive({ ...row, horizon, side, regime: regime[horizon], deriv: null, newsPoints, rsRank: rs.get(row.ticker.symbol) ?? null, explain: false });
        if (ev && !ev.failedGates.length && ev.score >= getPolicy().minWatch - 8) {
          cands.push({ row, horizon, side, score: ev.score });
        }
      }
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const shortlist = [...new Set(cands.map((c) => c.row.ticker.symbol))].slice(0, DERIV_SHORTLIST);
  const derivs = new Map<string, Derivatives | null>();
  await mapPool(shortlist, 6, async (sym) => {
    derivs.set(sym, await fetchDerivatives(sym).catch(() => null));
  });

  const signals: Signal[] = [];
  for (const c of cands) {
    const sym = c.row.ticker.symbol;
    if (!derivs.has(sym)) continue;
    const ctx: Ctx = {
      ...c.row,
      horizon: c.horizon,
      side: c.side,
      regime: regime[c.horizon],
      deriv: derivs.get(sym) ?? null,
      newsPoints: newsScore(news, c.row.ticker.base) / 4,
      rsRank: rs.get(sym) ?? null,
      explain: true,
    };
    const ev = evalLive(ctx);
    if (ev && ev.tier !== "none") signals.push(toSignal(ctx, ev, news));
  }
  signals.sort(bySetupQuality);

  const now = Date.now();
  return {
    generatedAt: new Date(now).toISOString(),
    strategyVersion: STRATEGY_VERSION,
    thresholds: { high: learned.minHigh, watch: learned.minWatch },
    regime,
    btc: { price: btcTicker?.markPrice ?? null, change24h: btcTicker?.priceChangePercent ?? null },
    universe: { eligible: eligible.length, scanned: rows.length, minQuoteVolume: MIN_QUOTE_VOLUME },
    nextCloses: { "1h": nextClose(INTERVAL_MS["1h"], now), "4h": nextClose(INTERVAL_MS["4h"], now) },
    signals,
    news: news.slice(0, 30),
    warnings,
  };
}

export class PairLookupError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Full four-way evaluation of one pair, including no-trade reasons. */
export async function analyzePair(query: string): Promise<PairResponse> {
  if (!query.trim()) throw new PairLookupError("Enter a pair, e.g. SOL, PEPE or WIFUSDT.", 400);
  const tickers = await fetchFuturesUniverse();
  const ticker = resolveFuturesPair(tickers, query);
  if (!ticker) throw new PairLookupError(
      `No crypto USDT-M perpetual on Binance Futures matches "${query}". Gold, metals, stocks and index contracts are excluded.`,
      404,
    );

  const [frames, btcFrames, deriv, news] = await Promise.all([
    loadFrames(ticker.symbol),
    loadFrames("BTCUSDT").catch(() => null),
    fetchDerivatives(ticker.symbol).catch(() => null),
    scrapeNews(tickers.map((t) => t.base)).catch(() => [] as NewsItem[]),
  ]);
  const regime = g.__altOracleRegime ?? marketRegime(btcFrames, { short: null, swing: null });
  const newsPoints = newsScore(news, ticker.base) / 4;
  const rsRank = g.__altOracleRs?.get(ticker.symbol) ?? null;

  const notes: string[] = [];
  const q = query.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (ticker.symbol !== q && `${q}USDT` !== ticker.symbol) notes.push(`Resolved "${query}" to ${ticker.symbol}.`);
  if (MAJOR_EXCLUDES.has(ticker.base)) notes.push(`${ticker.base} is a major; the scanner skips it but it is analysed here.`);

  const evaluations: Signal[] = [];
  for (const horizon of HORIZON_LIST) {
    for (const side of SIDES) {
      const ctx: Ctx = { ticker, frames, horizon, side, regime: regime[horizon], deriv, newsPoints, rsRank, explain: true };
      const ev = evalLive(ctx);
      if (ev) evaluations.push(toSignal(ctx, ev, news));
    }
  }
  if (!evaluations.length) notes.push("Not enough price history yet to evaluate this pair (newly listed).");
  evaluations.sort(bySetupQuality);

  return {
    query,
    symbol: ticker.symbol,
    note: notes.join(" ") || null,
    generatedAt: new Date().toISOString(),
    thresholds: { high: getPolicy().minHigh, watch: getPolicy().minWatch },
    evaluations,
  };
}
