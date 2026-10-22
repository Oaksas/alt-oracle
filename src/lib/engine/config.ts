import type { FactorKey, Horizon, Interval } from "./types";

export const STRATEGY_VERSION = "2.1";

export const THRESHOLDS = { high: 78, watch: 68 };

export const MIN_QUOTE_VOLUME = 15_000_000;

export const WEIGHTS: Record<FactorKey, number> = {
  trend: 25,
  momentum: 15,
  volume: 15,
  flow: 15,
  positioning: 10,
  entry: 10,
  liquidity: 10,
};

export const FACTOR_LABELS: Record<FactorKey, string> = {
  trend: "Trend alignment",
  momentum: "Momentum",
  volume: "Volume & price action",
  flow: "Open interest & order flow",
  positioning: "Funding & positioning",
  entry: "Volatility & entry quality",
  liquidity: "Liquidity",
};

export type FrameInterval = Exclude<Interval, "15m">;

export type HorizonConfig = {
  high: FrameInterval;
  mid: FrameInterval;
  label: string;
  maxHoldHours: number;
  entryWindowHours: number;
  idealRiskPct: [number, number];
  maxRiskPct: number;
  barsPerDay: number;
};

export const HORIZONS: Record<Horizon, HorizonConfig> = {
  short: {
    high: "4h",
    mid: "1h",
    label: "Short-term (hours to 3 days)",
    maxHoldHours: 72,
    entryWindowHours: 8,
    idealRiskPct: [1, 6],
    maxRiskPct: 9,
    barsPerDay: 24,
  },
  swing: {
    high: "1d",
    mid: "4h",
    label: "Swing (up to 1 month)",
    maxHoldHours: 720,
    entryWindowHours: 24,
    idealRiskPct: [2.5, 15],
    maxRiskPct: 22,
    barsPerDay: 6,
  },
};

export const INTERVAL_MS: Record<Interval, number> = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000,
};

export const COSTS = {
  takerFeePct: 0.05,
  slippagePct: 0.02,
};

/** Strategy knobs. Mutable so the backtest can trial variants; live code reads the same object. */
export const TUNING = {
  breakoutMaxAtr: 1.2,
  stopMinAtr: 1.0,
  stopMaxAtr: 2.8,
  tp1R: 2,
  tp2R: 3.5,
  // Short breakdowns lost in every backtest variant (alts squeeze after breaking down); shorts are taken on bounces only.
  allow: { longBreakout: true, longPullback: true, shortBreakout: false, shortPullback: true, extended: true },
  shortNeedsRiskOff: false,
  longBlockedInRiskOff: false,
  minAdx: 0,
  rsShortMax: 0.35,
  rsLongMin: 0.4,
  rsLongMax: 0.92,
};
export type Tuning = typeof TUNING;
