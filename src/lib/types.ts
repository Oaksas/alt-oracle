export type Horizon = "short" | "swing";

export type Side = "long" | "short";

export type CoinCategory = "memecoin" | "altcoin";

export type NewsItem = {
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  matchedTickers: string[];
  sentiment: number;
};

export type TickerSnapshot = {
  symbol: string;
  base: string;
  quote: string;
  lastPrice: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
  category: CoinCategory;
  fundingRate: number | null;
};

export type Technicals = {
  rsi1h: number | null;
  rsi1d: number | null;
  ema9_1h: number | null;
  ema21_1h: number | null;
  emaCross1h: "bullish" | "bearish" | "none";
  sma20_1d: number | null;
  change7d: number | null;
  change30d: number | null;
  volumeVsAvg1h: number | null;
  last6hChange: number | null;
  distanceFromHigh24h: number | null;
  distanceFromLow24h: number | null;
  fundingRate: number | null;
  fundingPct: number | null;
  atr1h: number | null;
  swingHigh24h: number | null;
  swingLow24h: number | null;
};

export type TradeLevels = {
  entry: number;
  exit: number;
  stop: number;
  riskReward: number;
  entryNote: string;
  exitNote: string;
};

export type PositionSignal = {
  id: string;
  side: Side;
  horizon: Horizon;
  symbol: string;
  pair: string;
  base: string;
  quote: string;
  category: CoinCategory;
  lastPrice: number;
  change24h: number;
  quoteVolume: number;
  score: number;
  confidence: number;
  technicals: Technicals;
  levels: TradeLevels;
  reasons: string[];
  relatedNews: NewsItem[];
  binanceUrl: string;
};

export type SignalResponse = {
  generatedAt: string;
  market: {
    btcChange24h: number | null;
    ethChange24h: number | null;
    coinsScanned: number;
    newsCount: number;
  };
  longs: PositionSignal[];
  shorts: PositionSignal[];
  news: NewsItem[];
  warnings: string[];
};

export type PairAnalysis = {
  query: string;
  resolvedSymbol: string;
  note: string | null;
  generatedAt: string;
  setups: PositionSignal[];
};
