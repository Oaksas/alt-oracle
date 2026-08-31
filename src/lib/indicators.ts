export function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

export function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
  }
  return prev;
}

export function rsi(values: number[], period = 14): number | null {
  if (values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function pctChange(from: number, to: number): number | null {
  if (!from) return null;
  return ((to - from) / from) * 100;
}

export function emaCross(
  emaFast: number | null,
  emaSlow: number | null,
): "bullish" | "bearish" | "none" {
  if (emaFast == null || emaSlow == null) return "none";
  const gap = (emaFast - emaSlow) / emaSlow;
  if (gap > 0.0015) return "bullish";
  if (gap < -0.0015) return "bearish";
  return "none";
}

export function atr(
  candles: { high: number; low: number; close: number }[],
  period = 14,
): number | null {
  if (candles.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const { high, low } = candles[i];
    trs.push(Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev)));
  }
  let value = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    value = (value * (period - 1) + trs[i]) / period;
  }
  return value;
}

export function roundPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return price;
  if (price >= 1000) return Math.round(price * 100) / 100;
  if (price >= 100) return Math.round(price * 1000) / 1000;
  if (price >= 1) return Math.round(price * 10_000) / 10_000;
  if (price >= 0.1) return Math.round(price * 100_000) / 100_000;
  if (price >= 0.01) return Number(price.toFixed(6));
  if (price >= 0.0001) return Number(price.toFixed(8));
  return Number(price.toPrecision(5));
}
