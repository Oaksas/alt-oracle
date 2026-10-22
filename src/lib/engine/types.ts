export type Interval = "15m" | "1h" | "4h" | "1d";
export type Horizon = "short" | "swing";
export type Side = "long" | "short";
export type CoinCategory = "memecoin" | "altcoin";
export type Tier = "high" | "watch" | "none";
export type SetupType = "breakout" | "pullback" | "extended";
export type LiveStatus = "enter" | "wait" | "missed" | "invalid";

export type Candle = {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  takerBuyVolume: number;
};

export type TickerSnapshot = {
  symbol: string;
  base: string;
  lastPrice: number;
  markPrice: number;
  priceChangePercent: number;
  quoteVolume: number;
  category: CoinCategory;
  fundingRate: number | null;
};

export type Derivatives = {
  oiChange4h: number | null;
  oiChange24h: number | null;
  longAccount: number | null;
  bookImbalance: number | null;
  spreadBps: number | null;
};

export type Regime = {
  label: "risk-on" | "risk-off" | "neutral";
  btcTrend: number;
  breadth: number | null;
};

export type FactorKey =
  | "trend"
  | "momentum"
  | "volume"
  | "flow"
  | "positioning"
  | "entry"
  | "liquidity";

export type FactorScore = {
  key: FactorKey;
  label: string;
  weight: number;
  value: number;
  points: number;
  detail: string;
};

export type Setup = {
  type: SetupType;
  trigger: string;
  entryLow: number;
  entryHigh: number;
  entry: number;
  stop: number;
  tp1: number;
  tp2: number;
  riskPct: number;
  roomR: number | null;
  invalidation: string;
  maxHoldHours: number;
  entryWindowHours: number;
};

export type Evaluation = {
  side: Side;
  horizon: Horizon;
  score: number;
  tier: Tier;
  factors: FactorScore[];
  failedGates: string[];
  setup: Setup | null;
  status: LiveStatus;
  reasons: string[];
};

export type NewsItem = {
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  matchedTickers: string[];
  sentiment: number;
};

export type Signal = Evaluation & {
  id: string;
  symbol: string;
  base: string;
  category: CoinCategory;
  livePrice: number;
  change24h: number;
  quoteVolume: number;
  fundingRate: number | null;
  signalBarTime: number;
  timeframes: { high: Interval; mid: Interval };
  derivatives: Derivatives | null;
  news: NewsItem[];
  binanceUrl: string;
};

export type ScanResponse = {
  generatedAt: string;
  strategyVersion: string;
  thresholds: { high: number; watch: number };
  regime: Record<Horizon, Regime>;
  btc: { price: number | null; change24h: number | null };
  universe: { eligible: number; scanned: number; minQuoteVolume: number };
  nextCloses: Record<"1h" | "4h", number>;
  signals: Signal[];
  news: NewsItem[];
  warnings: string[];
};

export type PairResponse = {
  query: string;
  symbol: string;
  note: string | null;
  generatedAt: string;
  thresholds: { high: number; watch: number };
  evaluations: Signal[];
};
