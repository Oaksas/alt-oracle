import { fetchClosedKlines, fetchFundingHistory, fetchFuturesUniverse, mapPool, type FundingPoint } from "../binance";
import { MAJOR_EXCLUDES } from "../universe";
import { HORIZONS, MIN_QUOTE_VOLUME, STRATEGY_VERSION, THRESHOLDS, TUNING } from "./config";
import { withoutLearnAsync } from "./policy";
import { evaluate, regimeFrom } from "./evaluate";
import { buildFrame, featuresAt, indexAtTime, type Frame } from "./frame";
import { simulateTrade } from "./simulate";
import type { Horizon, LiveStatus, Setup, Side } from "./types";

export const BACKTEST_BUCKETS = [55, 60, 65, 70, 75, 80, 85];

export type BucketStats = {
  minScore: number;
  trades: number;
  winRate: number;
  avgR: number;
  totalR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  tp1Rate: number;
};

export type BacktestResponse = {
  generatedAt: string;
  strategyVersion: string;
  thresholds: { high: number; watch: number };
  symbols: string[];
  tuning: typeof TUNING;
  costsNote: string;
  horizons: Record<Horizon, { from: number; to: number; signalsEvaluated: number; buckets: BucketStats[]; bySide: Record<Side, BucketStats[]>; byType: Record<string, BucketStats>; byExit: Record<string, number>; halves: BucketStats[][]; factorEdge: Record<Side, { lowR: number; highR: number }[]> }>;
};

type Raw = { time: number; score: number; side: Side; setup: Setup; status: LiveStatus; symbol: string; fv: number[] };
type Trade = { score: number; side: Side; r: number; tp1: boolean; exitTime: number; type: string; exit: string; fv: number[] };

function fundingAt(hist: FundingPoint[], time: number) {
  let lo = 0;
  let hi = hist.length - 1;
  let ans: number | null = null;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (hist[m].time <= time) {
      ans = hist[m].rate;
      lo = m + 1;
    } else hi = m - 1;
  }
  return ans;
}

function stats(minScore: number, trades: Trade[]): BucketStats {
  const t = trades.filter((x) => x.score >= minScore).sort((a, b) => a.exitTime - b.exitTime);
  let equity = 0;
  let peak = 0;
  let dd = 0;
  let wins = 0;
  let gross = 0;
  let loss = 0;
  let tp1 = 0;
  for (const x of t) {
    equity += x.r;
    peak = Math.max(peak, equity);
    dd = Math.min(dd, equity - peak);
    if (x.r > 0) {
      wins++;
      gross += x.r;
    } else loss -= x.r;
    if (x.tp1) tp1++;
  }
  const n = t.length;
  return {
    minScore,
    trades: n,
    winRate: n ? wins / n : 0,
    avgR: n ? equity / n : 0,
    totalR: equity,
    profitFactor: loss > 0 ? gross / loss : null,
    maxDrawdownR: dd,
    tp1Rate: n ? tp1 / n : 0,
  };
}

/**
 * Walk-forward replay of the live scoring engine over recent history for the most liquid pairs.
 * Derivatives (open interest, long/short, order book) have no deep history on Binance, so the
 * backtest scores those factors neutrally; live scores can differ by a few points.
 */
export async function runBacktest(symbolCount = 30): Promise<BacktestResponse> {
  return withoutLearnAsync(() => runBacktestInner(symbolCount));
}

async function runBacktestInner(symbolCount: number): Promise<BacktestResponse> {
  const tickers = await fetchFuturesUniverse();
  const symbols = tickers
    .filter((t) => !MAJOR_EXCLUDES.has(t.base) && t.quoteVolume >= MIN_QUOTE_VOLUME)
    .sort((a, b) => b.quoteVolume - a.quoteVolume)
    .slice(0, symbolCount)
    .map((t) => t.symbol);

  const load = async (sym: string) => {
    const [h1, h4, d1, funding] = await Promise.all([
      fetchClosedKlines(sym, "1h", 1500),
      fetchClosedKlines(sym, "4h", 1500),
      fetchClosedKlines(sym, "1d", 500),
      fetchFundingHistory(sym).catch(() => [] as FundingPoint[]),
    ]);
    return { sym, f: { "1h": buildFrame(h1, "1h"), "4h": buildFrame(h4, "4h"), "1d": buildFrame(d1, "1d") } as Record<string, Frame>, funding };
  };
  const btc = await load("BTCUSDT");
  const data = (await mapPool(symbols, 6, (s) => load(s).catch(() => null))).filter((x) => x != null);

  const out = {} as BacktestResponse["horizons"];
  for (const horizon of ["short", "swing"] as Horizon[]) {
    const cfg = HORIZONS[horizon];
    const raws: Raw[] = [];
    let from = Infinity;
    let to = 0;
    const tradesFor: Record<number, Trade[]> = {};
    for (const b of BACKTEST_BUCKETS) tradesFor[b] = [];

    for (const d of data) {
      const mid = d.f[cfg.mid];
      const high = d.f[cfg.high];
      const btcMid = btc.f[cfg.mid];
      const btcHigh = btc.f[cfg.high];
      const perSymbol: Raw[] = [];
      for (let i = 210; i < mid.candles.length - 1; i++) {
        const t = mid.candles[i].closeTime;
        const hiIdx = indexAtTime(high, t);
        if (hiIdx < 60) continue;
        let qv = 0;
        for (let k = Math.max(0, i - cfg.barsPerDay + 1); k <= i; k++) qv += mid.candles[k].quoteVolume;
        const regime = regimeFrom(
          featuresAt(btcHigh, indexAtTime(btcHigh, t)),
          featuresAt(btcMid, indexAtTime(btcMid, t)),
          null,
        );
        from = Math.min(from, t);
        to = Math.max(to, t);
        for (const side of ["long", "short"] as Side[]) {
          const ev = evaluate({
            horizon,
            side,
            high,
            hiIdx,
            mid,
            midIdx: i,
            livePrice: mid.candles[i].close,
            quoteVolume24h: qv,
            fundingRate: fundingAt(d.funding, t),
            deriv: null,
            regime,
            newsPoints: 0,
            rsRank: null,
            minQuoteVolume: MIN_QUOTE_VOLUME,
            now: null,
            explain: false,
          });
          if (ev?.setup && !ev.failedGates.length && ev.score >= BACKTEST_BUCKETS[0]) {
            perSymbol.push({ time: t, score: ev.score, side, setup: ev.setup, status: ev.status, symbol: d.sym, fv: ev.factors.map((f) => f.value) });
          }
        }
      }
      raws.push(...perSymbol);

      // One position per symbol and side at a time, for each minimum-score threshold independently.
      for (const minScore of BACKTEST_BUCKETS) {
        const busyUntil: Record<Side, number> = { long: 0, short: 0 };
        for (const r of perSymbol) {
          if (r.score < minScore || r.time < busyUntil[r.side]) continue;
          const startIdx = indexAtTime(mid, r.time) + 1;
          const bars = mid.candles.slice(startIdx, startIdx + Math.ceil((cfg.entryWindowHours + cfg.maxHoldHours) / (cfg.mid === "1h" ? 1 : 4)) + 2);
          const res = simulateTrade({ side: r.side, setup: r.setup, statusAtSignal: r.status, signalTime: r.time, bars, now: Infinity });
          if (res.state === "closed") {
            tradesFor[minScore].push({ score: r.score, side: r.side, r: res.r, tp1: res.tp1Hit, exitTime: res.exitTime!, type: r.setup.type, exit: res.exitReason ?? "", fv: r.fv });
            busyUntil[r.side] = res.exitTime!;
          } else if (res.state === "open") {
            busyUntil[r.side] = Infinity;
          } else {
            busyUntil[r.side] = r.time + cfg.entryWindowHours * 3_600_000;
          }
        }
      }
    }

    out[horizon] = {
      from,
      to,
      signalsEvaluated: raws.length,
      buckets: BACKTEST_BUCKETS.map((b) => stats(b, tradesFor[b])),
      bySide: {
        long: BACKTEST_BUCKETS.map((b) => stats(b, tradesFor[b].filter((t) => t.side === "long"))),
        short: BACKTEST_BUCKETS.map((b) => stats(b, tradesFor[b].filter((t) => t.side === "short"))),
      },
      byType: Object.fromEntries(
        ["breakout", "pullback", "extended"].flatMap((ty) =>
          (["long", "short"] as Side[]).map((sd) => [`${sd}-${ty}`, stats(BACKTEST_BUCKETS[0], tradesFor[BACKTEST_BUCKETS[0]].filter((t) => t.type === ty && t.side === sd))]),
        ),
      ),
      halves: [THRESHOLDS.watch, THRESHOLDS.high].map((b) => {
        const t = [...tradesFor[b] ?? tradesFor[BACKTEST_BUCKETS[0]]].sort((x, y) => x.exitTime - y.exitTime);
        const midT = (from + to) / 2;
        return [stats(b, t.filter((x) => x.exitTime < midT)), stats(b, t.filter((x) => x.exitTime >= midT))];
      }),
      factorEdge: Object.fromEntries(
        (["long", "short"] as Side[]).map((sd) => {
          const t = tradesFor[BACKTEST_BUCKETS[0]].filter((x) => x.side === sd);
          return [sd, (t[0]?.fv ?? []).map((_, k) => {
            const sorted = [...t].sort((a, b) => a.fv[k] - b.fv[k]);
            const third = Math.floor(sorted.length / 3);
            const avg = (xs: Trade[]) => (xs.length ? xs.reduce((a, x) => a + x.r, 0) / xs.length : 0);
            return { lowR: avg(sorted.slice(0, third)), highR: avg(sorted.slice(-third)) };
          })];
        }),
      ) as Record<Side, { lowR: number; highR: number }[]>,
      byExit: tradesFor[BACKTEST_BUCKETS[0]].reduce<Record<string, number>>((acc, t) => ((acc[t.exit] = (acc[t.exit] ?? 0) + 1), acc), {}),
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    strategyVersion: STRATEGY_VERSION,
    thresholds: THRESHOLDS,
    symbols: data.map((d) => d.sym),
    tuning: TUNING,
    costsNote: "Universe is today's most liquid pairs, which flatters recent winners. 0.14% round-trip (taker fee + slippage) deducted from every trade. Stop assumed before target when both print in one candle. Funding payments not included.",
    horizons: out,
  };
}
