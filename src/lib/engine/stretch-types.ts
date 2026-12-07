import type { LiveStatus, Setup } from "./types";

export type StretchTag = "at-high" | "near-high" | "up-50" | "up-200" | "up-400";
export type StretchKind = "crypto" | "stock";

export type StretchIdea = {
  id: string;
  symbol: string;
  base: string;
  kind: StretchKind;
  market: "US" | "HK" | "KR" | "TW" | "CN" | null;
  category: "memecoin" | "altcoin" | "stock";
  markPrice: number;
  change24h: number;
  quoteVolume: number;
  fundingRate: number | null;
  binanceUrl: string;
  /** Highest daily high in the loaded history. */
  periodHigh: number;
  /** How far the mark sits under that high. Negative means the mark is through it. */
  belowHighPct: number;
  historyBars: number;
  /** False when the daily request filled the 500-bar cap, so the high is about 16 months, not the listing high. */
  sinceListing: boolean;
  gain7d: number | null;
  gain30d: number | null;
  gain90d: number | null;
  tags: StretchTag[];
  signalTime: number;
  setup: Setup | null;
  status: LiveStatus;
};

export type StretchResponse = {
  generatedAt: string;
  scanned: { crypto: number; stocks: number };
  ideas: StretchIdea[];
  warnings: string[];
};

export function bestGain(idea: Pick<StretchIdea, "gain7d" | "gain30d" | "gain90d">) {
  return Math.max(idea.gain7d ?? 0, idea.gain30d ?? 0, idea.gain90d ?? 0);
}

/** Tags that apply together: a +400% name also carries +200% and +50%. */
export function stretchTags(belowHighPct: number, gains: (number | null)[]): StretchTag[] {
  const best = Math.max(0, ...gains.filter((g): g is number => g != null && Number.isFinite(g)));
  const tags: StretchTag[] = [];
  if (best >= 50) tags.push("up-50");
  if (best >= 200) tags.push("up-200");
  if (best >= 400) tags.push("up-400");
  if (belowHighPct <= 1.5) tags.push("at-high");
  else if (belowHighPct <= 8) tags.push("near-high");
  return tags;
}
