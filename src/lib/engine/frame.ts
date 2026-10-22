import { adxSeries, atrSeries, emaSeries, macdHistSeries, pivots, rsiSeries, type Series } from "./series";
import type { Candle, Interval } from "./types";

export const PIVOT_SPAN = 3;

export type Frame = {
  interval: Interval;
  candles: Candle[];
  close: number[];
  ema20: Series;
  ema50: Series;
  ema200: Series;
  rsi: Series;
  atr: Series;
  adx: Series;
  plusDi: Series;
  minusDi: Series;
  macdHist: Series;
  pivotHighs: number[];
  pivotLows: number[];
};

export function buildFrame(candles: Candle[], interval: Interval): Frame {
  const close = candles.map((c) => c.close);
  const { adx, plusDi, minusDi } = adxSeries(candles, 14);
  const { highs, lows } = pivots(candles, PIVOT_SPAN);
  return {
    interval,
    candles,
    close,
    ema20: emaSeries(close, 20),
    ema50: emaSeries(close, 50),
    ema200: emaSeries(close, 200),
    rsi: rsiSeries(close, 14),
    atr: atrSeries(candles, 14),
    adx,
    plusDi,
    minusDi,
    macdHist: macdHistSeries(close),
    pivotHighs: highs,
    pivotLows: lows,
  };
}

/** Index of the last candle whose close time is at or before `time`, or -1. */
export function indexAtTime(frame: Frame, time: number) {
  const c = frame.candles;
  let lo = 0;
  let hi = c.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (c[mid].closeTime <= time) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export type TfFeatures = {
  close: number;
  open: number;
  ema20: number;
  ema50: number;
  ema200: number | null;
  ema50SlopeAtr: number;
  adx: number;
  plusDi: number;
  minusDi: number;
  rsi: number;
  macdHist: number;
  macdHistPrev: number;
  rocAtr: number;
  atr: number;
  atrPct: number;
  relVol: number;
  sideVolShare: number;
  takerBuyRatio: number;
  donHigh: number;
  donLow: number;
  closePos: number;
  distEma20Atr: number;
  closeTime: number;
};

const MIN_BARS = 60;

function median(values: number[]) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function featuresAt(f: Frame, i: number): TfFeatures | null {
  if (i < MIN_BARS || i >= f.candles.length) return null;
  const ema20 = f.ema20[i];
  const ema50 = f.ema50[i];
  const ema50Prev = f.ema50[i - 5];
  const atr = f.atr[i];
  const rsi = f.rsi[i];
  const adx = f.adx[i];
  const pdi = f.plusDi[i];
  const mdi = f.minusDi[i];
  const hist = f.macdHist[i];
  const histPrev = f.macdHist[i - 1];
  if (
    ema20 == null || ema50 == null || ema50Prev == null || atr == null || atr <= 0 ||
    rsi == null || adx == null || pdi == null || mdi == null || hist == null || histPrev == null
  ) {
    return null;
  }
  const c = f.candles;
  const bar = c[i];

  const vols: number[] = [];
  for (let k = Math.max(0, i - 50); k < i; k++) vols.push(c[k].volume);
  const medVol = median(vols);

  let up = 0;
  let total = 0;
  let taker = 0;
  let takerVol = 0;
  for (let k = i - 9; k <= i; k++) {
    total += c[k].volume;
    if (c[k].close >= c[k].open) up += c[k].volume;
    if (k > i - 6) {
      taker += c[k].takerBuyVolume;
      takerVol += c[k].volume;
    }
  }

  let donHigh = -Infinity;
  let donLow = Infinity;
  for (let k = i - 20; k < i; k++) {
    donHigh = Math.max(donHigh, c[k].high);
    donLow = Math.min(donLow, c[k].low);
  }

  const range = bar.high - bar.low;
  return {
    close: bar.close,
    open: bar.open,
    ema20,
    ema50,
    ema200: f.ema200[i],
    ema50SlopeAtr: (ema50 - ema50Prev) / atr,
    adx,
    plusDi: pdi,
    minusDi: mdi,
    rsi,
    macdHist: hist,
    macdHistPrev: histPrev,
    rocAtr: (bar.close - c[i - 10].close) / atr,
    atr,
    atrPct: (atr / bar.close) * 100,
    relVol: medVol > 0 ? bar.volume / medVol : 1,
    sideVolShare: total > 0 ? up / total : 0.5,
    takerBuyRatio: takerVol > 0 ? taker / takerVol : 0.5,
    donHigh,
    donLow,
    closePos: range > 0 ? (bar.close - bar.low) / range : 0.5,
    distEma20Atr: (bar.close - ema20) / atr,
    closeTime: bar.closeTime,
  };
}

/** Confirmed pivot lows (support) below `price`, most recent first, looking back `lookback` bars. */
export function supportBelow(f: Frame, i: number, price: number, lookback: number) {
  for (let p = f.pivotLows.length - 1; p >= 0; p--) {
    const j = f.pivotLows[p];
    if (j + PIVOT_SPAN > i) continue;
    if (j < i - lookback) break;
    const low = f.candles[j].low;
    if (low < price) return low;
  }
  return null;
}

export function resistanceAbove(f: Frame, i: number, price: number, lookback: number) {
  for (let p = f.pivotHighs.length - 1; p >= 0; p--) {
    const j = f.pivotHighs[p];
    if (j + PIVOT_SPAN > i) continue;
    if (j < i - lookback) break;
    const high = f.candles[j].high;
    if (high > price) return high;
  }
  return null;
}

/** Nearest confirmed swing level in the trade direction that would cap the move. */
export function nearestObstacle(
  f: Frame,
  i: number,
  price: number,
  side: "long" | "short",
  lookback: number,
) {
  let best: number | null = null;
  const list = side === "long" ? f.pivotHighs : f.pivotLows;
  for (let p = list.length - 1; p >= 0; p--) {
    const j = list[p];
    if (j + PIVOT_SPAN > i) continue;
    if (j < i - lookback) break;
    const level = side === "long" ? f.candles[j].high : f.candles[j].low;
    if (side === "long" && level > price && (best == null || level < best)) best = level;
    if (side === "short" && level < price && (best == null || level > best)) best = level;
  }
  return best;
}
