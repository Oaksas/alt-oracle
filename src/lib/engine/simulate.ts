import { COSTS } from "./config";
import type { Candle, LiveStatus, Setup, Side } from "./types";

export type TradeState = "pending" | "open" | "closed" | "expired" | "cancelled";
export type ExitReason = "stop" | "breakeven" | "tp2" | "time" | null;

export type TradeResult = {
  state: TradeState;
  fillPrice: number | null;
  fillTime: number | null;
  exitTime: number | null;
  exitReason: ExitReason;
  tp1Hit: boolean;
  /** Net R after fees and slippage. For open trades, the mark-to-market R. */
  r: number;
  maxFavorableR: number;
  maxAdverseR: number;
};

export type SimOptions = {
  side: Side;
  setup: Setup;
  /** Status at signal time: "enter" fills at the next bar open, otherwise a resting limit at `setup.entry`. */
  statusAtSignal: LiveStatus;
  signalTime: number;
  /** Candles that open at or after `signalTime`, oldest first. */
  bars: Candle[];
  now: number;
};

const ROUND_TRIP_PCT = 2 * (COSTS.takerFeePct + COSTS.slippagePct);

/**
 * Conservative bar-by-bar trade replay:
 * - stop is assumed to hit before any target when both are inside one bar;
 * - targets are not credited on the fill bar;
 * - half closes at TP1 and the stop moves to entry; the rest exits at TP2, stop, or time.
 */
export function simulateTrade(o: SimOptions): TradeResult {
  const { side, setup } = o;
  const s = side === "long" ? 1 : -1;
  const res: TradeResult = {
    state: "pending",
    fillPrice: null,
    fillTime: null,
    exitTime: null,
    exitReason: null,
    tp1Hit: false,
    r: 0,
    maxFavorableR: 0,
    maxAdverseR: 0,
  };
  const windowEnd = o.signalTime + setup.entryWindowHours * 3_600_000;
  let entry = 0;
  let risk = 0;
  let stop = setup.stop;
  let realized = 0;
  let i = 0;

  for (; i < o.bars.length; i++) {
    const b = o.bars[i];
    if (b.openTime < o.signalTime) continue;
    if (b.openTime >= windowEnd) {
      res.state = "expired";
      return res;
    }
    const gapThroughStop = s > 0 ? b.open <= setup.stop : b.open >= setup.stop;
    if (gapThroughStop) {
      res.state = "cancelled";
      return res;
    }
    if (o.statusAtSignal === "enter") {
      entry = b.open;
    } else {
      const touched = s > 0 ? b.low <= setup.entry : b.high >= setup.entry;
      if (!touched) {
        const ranAway = s > 0 ? b.high >= setup.tp1 : b.low <= setup.tp1;
        if (ranAway) {
          res.state = "cancelled";
          return res;
        }
        continue;
      }
      entry = s > 0 ? Math.min(b.open, setup.entry) : Math.max(b.open, setup.entry);
    }
    risk = Math.abs(entry - setup.stop);
    if (risk <= 0) {
      res.state = "cancelled";
      return res;
    }
    res.fillPrice = entry;
    res.fillTime = b.openTime;
    res.state = "open";
    const hitStop = s > 0 ? b.low <= stop : b.high >= stop;
    if (hitStop) return close(res, -1, b.closeTime, "stop", entry, risk);
    break;
  }
  if (res.state !== "open") {
    if (o.now >= windowEnd) res.state = "expired";
    return res;
  }

  const holdEnd = res.fillTime! + setup.maxHoldHours * 3_600_000;
  let lastClose = o.bars[i].close;
  let size = 1;
  track(res, s, entry, risk, o.bars[i]);

  for (i = i + 1; i < o.bars.length; i++) {
    const b = o.bars[i];
    track(res, s, entry, risk, b);
    const hitStop = s > 0 ? b.low <= stop : b.high >= stop;
    if (hitStop) {
      const r = realized + size * ((s * (stop - entry)) / risk);
      return close(res, r, b.closeTime, res.tp1Hit ? "breakeven" : "stop", entry, risk);
    }
    if (!res.tp1Hit && (s > 0 ? b.high >= setup.tp1 : b.low <= setup.tp1)) {
      res.tp1Hit = true;
      realized += 0.5 * ((s * (setup.tp1 - entry)) / risk);
      size = 0.5;
      stop = entry;
    }
    if (res.tp1Hit && (s > 0 ? b.high >= setup.tp2 : b.low <= setup.tp2)) {
      const r = realized + size * ((s * (setup.tp2 - entry)) / risk);
      return close(res, r, b.closeTime, "tp2", entry, risk);
    }
    lastClose = b.close;
    if (b.closeTime >= holdEnd) {
      const r = realized + size * ((s * (b.close - entry)) / risk);
      return close(res, r, b.closeTime, "time", entry, risk);
    }
  }
  res.r = realized + size * ((s * (lastClose - entry)) / risk) - costR(entry, risk);
  return res;
}

function costR(entry: number, risk: number) {
  return ((ROUND_TRIP_PCT / 100) * entry) / risk;
}

function track(res: TradeResult, s: number, entry: number, risk: number, b: Candle) {
  const fav = (s > 0 ? b.high - entry : entry - b.low) / risk;
  const adv = (s > 0 ? b.low - entry : entry - b.high) / risk;
  res.maxFavorableR = Math.max(res.maxFavorableR, fav);
  res.maxAdverseR = Math.min(res.maxAdverseR, adv);
}

function close(res: TradeResult, grossR: number, time: number, reason: ExitReason, entry: number, risk: number) {
  res.state = "closed";
  res.exitTime = time;
  res.exitReason = reason;
  res.r = grossR - costR(entry, risk);
  return res;
}
