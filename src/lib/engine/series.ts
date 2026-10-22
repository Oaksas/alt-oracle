import type { Candle } from "./types";

export type Series = (number | null)[];

export function emaSeries(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i];
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsiSeries(values: number[], period = 14): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function trueRange(c: Candle[], i: number) {
  if (i === 0) return c[0].high - c[0].low;
  const prev = c[i - 1].close;
  return Math.max(c[i].high - c[i].low, Math.abs(c[i].high - prev), Math.abs(c[i].low - prev));
}

export function atrSeries(c: Candle[], period = 14): Series {
  const out: Series = new Array(c.length).fill(null);
  if (c.length <= period) return out;
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trueRange(c, i);
  let value = sum / period;
  out[period] = value;
  for (let i = period + 1; i < c.length; i++) {
    value = (value * (period - 1) + trueRange(c, i)) / period;
    out[i] = value;
  }
  return out;
}

export function adxSeries(c: Candle[], period = 14) {
  const n = c.length;
  const adx: Series = new Array(n).fill(null);
  const plusDi: Series = new Array(n).fill(null);
  const minusDi: Series = new Array(n).fill(null);
  if (n <= period * 2) return { adx, plusDi, minusDi };

  let tr = 0;
  let pdm = 0;
  let mdm = 0;
  const dx: number[] = [];
  for (let i = 1; i < n; i++) {
    const up = c[i].high - c[i - 1].high;
    const down = c[i - 1].low - c[i].low;
    const p = up > down && up > 0 ? up : 0;
    const m = down > up && down > 0 ? down : 0;
    const t = trueRange(c, i);
    if (i <= period) {
      tr += t;
      pdm += p;
      mdm += m;
      if (i < period) continue;
    } else {
      tr = tr - tr / period + t;
      pdm = pdm - pdm / period + p;
      mdm = mdm - mdm / period + m;
    }
    const pdi = tr === 0 ? 0 : (100 * pdm) / tr;
    const mdi = tr === 0 ? 0 : (100 * mdm) / tr;
    plusDi[i] = pdi;
    minusDi[i] = mdi;
    const sum = pdi + mdi;
    dx.push(sum === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / sum);
    if (dx.length === period) {
      adx[i] = dx.reduce((a, b) => a + b, 0) / period;
    } else if (dx.length > period) {
      adx[i] = ((adx[i - 1] as number) * (period - 1) + dx[dx.length - 1]) / period;
    }
  }
  return { adx, plusDi, minusDi };
}

export function macdHistSeries(values: number[]): Series {
  const fast = emaSeries(values, 12);
  const slow = emaSeries(values, 26);
  const macd: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const f = fast[i];
    const s = slow[i];
    if (f != null && s != null) {
      macd.push(f - s);
      idx.push(i);
    }
  }
  const signal = emaSeries(macd, 9);
  const out: Series = new Array(values.length).fill(null);
  for (let j = 0; j < macd.length; j++) {
    const s = signal[j];
    if (s != null) out[idx[j]] = macd[j] - s;
  }
  return out;
}

export function pivots(c: Candle[], span = 3) {
  const highs: number[] = [];
  const lows: number[] = [];
  for (let j = span; j < c.length - span; j++) {
    let isHigh = true;
    let isLow = true;
    for (let k = j - span; k <= j + span; k++) {
      if (k === j) continue;
      if (c[k].high >= c[j].high) isHigh = false;
      if (c[k].low <= c[j].low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push(j);
    if (isLow) lows.push(j);
  }
  return { highs, lows };
}
