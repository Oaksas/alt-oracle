import { atr, ema, emaCross, pctChange, roundPrice, rsi, sma } from "./indicators";
import {
  fetchFuturesUniverse,
  fetchKlines,
  findTicker,
  mapPool,
  resolveFuturesPair,
  selectUniverse,
  type Kline,
} from "./binance";
import { newsForTicker, newsScore, scrapeNews } from "./news";
import type {
  Horizon,
  PairAnalysis,
  PositionSignal,
  Side,
  SignalResponse,
  Technicals,
  TickerSnapshot,
  TradeLevels,
} from "./types";
import { binanceFuturesUrl, stripContractMultiplier } from "./universe";

type CacheEntry = { expires: number; value: SignalResponse };
let cache: CacheEntry | null = null;
const CACHE_MS = 55_000;

function formatPrice(price: number) {
  if (price >= 1000) return price.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString(undefined, { maximumFractionDigits: 4 });
  if (price >= 0.01) return price.toFixed(6);
  return price.toPrecision(4);
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function avgVolume(klines: Kline[], n = 24) {
  if (!klines.length) return null;
  const slice = klines.slice(-n);
  return slice.reduce((s, k) => s + k.volume, 0) / slice.length;
}

function buildTechnicals(hourly: Kline[], daily: Kline[], ticker: TickerSnapshot): Technicals {
  const hCloses = hourly.map((k) => k.close);
  const dCloses = daily.map((k) => k.close);
  const ema9 = ema(hCloses, 9);
  const ema21 = ema(hCloses, 21);
  const last6 = hCloses.length >= 7 ? pctChange(hCloses[hCloses.length - 7], hCloses.at(-1)!) : null;
  const change7d =
    dCloses.length >= 8 ? pctChange(dCloses[dCloses.length - 8], dCloses.at(-1)!) : null;
  const change30d =
    dCloses.length >= 2 ? pctChange(dCloses[0], dCloses.at(-1)!) : null;
  const avgVol = avgVolume(hourly, 24);
  const lastVol = hourly.at(-1)?.volume ?? null;
  const range = ticker.highPrice - ticker.lowPrice;

  const last24 = hourly.slice(-24);
  const swingHigh24h = last24.length
    ? Math.max(...last24.map((k) => k.high))
    : ticker.highPrice;
  const swingLow24h = last24.length
    ? Math.min(...last24.map((k) => k.low))
    : ticker.lowPrice;

  return {
    rsi1h: rsi(hCloses, 14),
    rsi1d: rsi(dCloses, 14),
    ema9_1h: ema9,
    ema21_1h: ema21,
    emaCross1h: emaCross(ema9, ema21),
    sma20_1d: sma(dCloses, 20),
    change7d,
    change30d,
    volumeVsAvg1h: avgVol && lastVol != null ? lastVol / avgVol : null,
    last6hChange: last6,
    distanceFromHigh24h: range > 0 ? ((ticker.highPrice - ticker.lastPrice) / range) * 100 : null,
    distanceFromLow24h: range > 0 ? ((ticker.lastPrice - ticker.lowPrice) / range) * 100 : null,
    fundingRate: ticker.fundingRate,
    fundingPct: ticker.fundingRate == null ? null : ticker.fundingRate * 100,
    atr1h: atr(hourly, 14),
    swingHigh24h,
    swingLow24h,
  };
}

function scoreHorizon(
  horizon: Horizon,
  ticker: TickerSnapshot,
  tech: Technicals,
  nScore: number,
  btcChange: number | null,
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  const price = formatPrice(ticker.lastPrice);

  reasons.push(
    `${ticker.symbol} USDT-M perpetual last traded at ${price} USDT, ${ticker.priceChangePercent >= 0 ? "up" : "down"} ${Math.abs(ticker.priceChangePercent).toFixed(2)}% over 24h on ${formatUsd(ticker.quoteVolume)} of futures USDT volume. This book only lists Binance USDⓈ-M perps — no spot pairs.`,
  );

  if (tech.fundingPct != null) {
    const f = tech.fundingPct;
    if (f >= 0.03) {
      score -= horizon === "short" ? 12 : 8;
      reasons.push(
        `Last funding is ${f.toFixed(4)}% (longs pay shorts). Crowded leverage longs are the fuel for a squeeze-down; prefer shorts or wait for funding to cool before longing.`,
      );
    } else if (f <= -0.01) {
      score += horizon === "short" ? 12 : 8;
      reasons.push(
        `Last funding is ${f.toFixed(4)}% (shorts pay longs). Crowded shorts on a perp often squeeze up; that supports a leveraged long if the tape agrees.`,
      );
    } else {
      reasons.push(
        `Last funding is ${f.toFixed(4)}%. Not an extreme crowding print, so size from the chart rather than from funding.`,
      );
    }
  }

  if (horizon === "short") {
    if (tech.rsi1h != null) {
      if (tech.rsi1h <= 32) {
        score += 22;
        reasons.push(
          `1h RSI is ${tech.rsi1h.toFixed(1)} (oversold). Short-term mean reversion favors a bounce long if selling pressure is fading.`,
        );
      } else if (tech.rsi1h >= 68) {
        score -= 22;
        reasons.push(
          `1h RSI is ${tech.rsi1h.toFixed(1)} (overbought). Momentum is stretched; fade-the-rip shorts have a statistical edge until RSI cools.`,
        );
      } else if (tech.rsi1h < 45) {
        score += 8;
        reasons.push(`1h RSI at ${tech.rsi1h.toFixed(1)} sits on the weak side of 50, leaving room for a relief long.`);
      } else if (tech.rsi1h > 55) {
        score -= 8;
        reasons.push(`1h RSI at ${tech.rsi1h.toFixed(1)} is above 50, so dip-buys are lower quality than momentum shorts.`);
      } else {
        reasons.push(`1h RSI is neutral at ${tech.rsi1h.toFixed(1)}.`);
      }
    }

    if (tech.emaCross1h === "bullish") {
      score += 16;
      reasons.push(
        `1h EMA9 is above EMA21 — short-term trend is up. Pullbacks into the 9/21 stack are the preferred long entries.`,
      );
    } else if (tech.emaCross1h === "bearish") {
      score -= 16;
      reasons.push(
        `1h EMA9 is below EMA21 — short-term trend is down. Rallies into the EMAs are preferred short entries.`,
      );
    }

    if (tech.last6hChange != null) {
      if (tech.last6hChange <= -6) {
        score += 8;
        reasons.push(`Price dropped ${tech.last6hChange.toFixed(1)}% in the last 6 hours. Washed-out alts often bounce hard; this is a tactical long overlay, not a trend call.`);
      } else if (tech.last6hChange >= 8) {
        score -= 10;
        reasons.push(`Price pumped ${tech.last6hChange.toFixed(1)}% in 6 hours. Late longs on memes get trapped; a short-term short/fade is cleaner.`);
      } else {
        reasons.push(`6-hour return is ${tech.last6hChange.toFixed(1)}% — no extreme extension.`);
      }
    }

    if (tech.volumeVsAvg1h != null && tech.volumeVsAvg1h >= 1.6) {
      const dir = ticker.priceChangePercent >= 0 ? "with green candles" : "into the selloff";
      score += ticker.priceChangePercent >= 0 ? 10 : -10;
      reasons.push(
        `Latest 1h volume is ${tech.volumeVsAvg1h.toFixed(1)}× the 24h hourly average ${dir}. Volume expansion confirms the active side.`,
      );
    }

    if (tech.distanceFromLow24h != null && tech.distanceFromLow24h <= 12 && ticker.priceChangePercent < 0) {
      score += 7;
      reasons.push(`Trading near the 24h low (only ${tech.distanceFromLow24h.toFixed(0)}% up the day's range) — bounce longs have defined invalidation under the low.`);
    }
    if (tech.distanceFromHigh24h != null && tech.distanceFromHigh24h <= 12 && ticker.priceChangePercent > 0) {
      score -= 7;
      reasons.push(`Pinned near the 24h high. Continuation is possible, but the cleaner short-term trade is a failed-break short if the high rejects.`);
    }
  } else {
    if (tech.rsi1d != null) {
      if (tech.rsi1d <= 38) {
        score += 18;
        reasons.push(`Daily RSI is ${tech.rsi1d.toFixed(1)}. For a 1–4 week swing, oversold alts that hold structure often mean-revert over weeks, not hours.`);
      } else if (tech.rsi1d >= 70) {
        score -= 18;
        reasons.push(`Daily RSI is ${tech.rsi1d.toFixed(1)} — a multi-week stretch. Swing shorts / take-profit on strength fit a ≤1 month book better than chasing.`);
      } else {
        reasons.push(`Daily RSI is ${tech.rsi1d.toFixed(1)}, so the 1-month view leans on trend vs. the 20-day average rather than exhaustion.`);
      }
    }

    if (tech.sma20_1d != null) {
      const vsSma = ((ticker.lastPrice - tech.sma20_1d) / tech.sma20_1d) * 100;
      if (vsSma > 4) {
        score += 14;
        reasons.push(`Price is ${vsSma.toFixed(1)}% above the 20-day SMA (${formatPrice(tech.sma20_1d)}). The monthly trend is still up; buy pullbacks, not breakdowns.`);
      } else if (vsSma < -4) {
        score -= 14;
        reasons.push(`Price is ${Math.abs(vsSma).toFixed(1)}% below the 20-day SMA (${formatPrice(tech.sma20_1d)}). Swing bias is short until it reclaims the average.`);
      } else {
        reasons.push(`Price is hugging the 20-day SMA (${formatPrice(tech.sma20_1d)}) — 1-month direction is undecided; wait for a close away from the average.`);
      }
    }

    if (tech.change7d != null) {
      score += clamp(tech.change7d / 4, -12, 12);
      reasons.push(`7-day return is ${tech.change7d.toFixed(1)}%. Weekly flow still matters more than a single 24h candle for a ≤1 month position.`);
    }
    if (tech.change30d != null) {
      score += clamp(tech.change30d / 8, -10, 10);
      reasons.push(`~30-day return is ${tech.change30d.toFixed(1)}%, which sets the regime this swing would be trading with or against.`);
    }
  }

  if (nScore > 3) {
    score += nScore;
    reasons.push(`Latest headlines mentioning ${ticker.base} skew bullish (news score +${nScore}). Listings, inflows, or narrative heat can extend alts and memes.`);
  } else if (nScore < -3) {
    score += nScore;
    reasons.push(`Latest headlines mentioning ${ticker.base} skew bearish (news score ${nScore}). Hacks, unlocks, or legal heat are classic short catalysts.`);
  } else {
    reasons.push(`No strong coin-specific headline cluster right now — this call is driven by tape, not a single story.`);
  }

  if (btcChange != null) {
    if (btcChange <= -3) {
      score -= horizon === "short" ? 6 : 4;
      reasons.push(`Bitcoin is ${btcChange.toFixed(1)}% on the day. Alt and meme longs have a worse hit-rate when BTC is offered; size down or prefer shorts.`);
    } else if (btcChange >= 2.5) {
      score += horizon === "short" ? 5 : 3;
      reasons.push(`Bitcoin is +${btcChange.toFixed(1)}% on the day, which historically lifts high-beta alts and memes. Longs have a tailwind.`);
    } else {
      reasons.push(`Bitcoin is ${btcChange.toFixed(1)}% on the day — a quiet tape, so coin-specific setup quality matters more than beta.`);
    }
  }

  if (ticker.category === "memecoin") {
    reasons.push(
      `${ticker.base} is treated as a memecoin perpetual: 10–30% wicks liquidate high leverage. Keep leverage modest, use isolated margin, and never full-size a 1-month meme perp.`,
    );
    if (horizon === "swing") score *= 0.72;
  } else {
    reasons.push(
      `${ticker.base} is a liquid alt USDT-M perp. Correlation still spikes on BTC risk-off, and funding can flip against a held 1-month long — trail or reduce if BTC breaks down.`,
    );
  }

  return { score, reasons };
}

function planLevels(
  side: Side,
  horizon: Horizon,
  ticker: TickerSnapshot,
  tech: Technicals,
): TradeLevels {
  const last = ticker.lastPrice;
  const meme = ticker.category === "memecoin";
  const atr1h = tech.atr1h && tech.atr1h > 0 ? tech.atr1h : last * (meme ? 0.035 : 0.018);
  const stopAtr = horizon === "short" ? (meme ? 1.35 : 1.15) : meme ? 2.3 : 1.9;
  const tpAtr = horizon === "short" ? (meme ? 2.4 : 2.15) : meme ? 4.4 : 3.6;
  const pull = 0.28 * atr1h;
  const ema9 = tech.ema9_1h;

  let entry = last;
  let entryNote: string;
  if (side === "long") {
    const pullback = ema9 != null && ema9 < last ? Math.max(ema9, last - pull) : last - pull * 0.45;
    entry = Math.min(last, pullback);
    entryNote =
      entry < last * 0.999
        ? `Limit long on a dip toward ${formatPrice(entry)} (1h EMA / 0.3 ATR). Do not chase above last.`
        : `Market long near last ${formatPrice(last)} if the bid is holding.`;
  } else {
    const bounce = ema9 != null && ema9 > last ? Math.min(ema9, last + pull) : last + pull * 0.45;
    entry = Math.max(last, bounce);
    entryNote =
      entry > last * 1.001
        ? `Limit short on a bounce toward ${formatPrice(entry)} (1h EMA / 0.3 ATR). Do not chase the dump.`
        : `Market short near last ${formatPrice(last)} if the offer is holding.`;
  }

  let stop: number;
  let exit: number;
  if (side === "long") {
    const structure = tech.swingLow24h != null ? tech.swingLow24h - 0.15 * atr1h : entry - stopAtr * atr1h;
    stop = Math.min(entry - stopAtr * atr1h, structure);
    exit = entry + tpAtr * atr1h;
    if (tech.swingHigh24h != null && tech.swingHigh24h > entry) {
      exit = Math.max(exit, tech.swingHigh24h);
    }
  } else {
    const structure = tech.swingHigh24h != null ? tech.swingHigh24h + 0.15 * atr1h : entry + stopAtr * atr1h;
    stop = Math.max(entry + stopAtr * atr1h, structure);
    exit = entry - tpAtr * atr1h;
    if (tech.swingLow24h != null && tech.swingLow24h < entry) {
      exit = Math.min(exit, tech.swingLow24h);
    }
  }

  const risk = Math.abs(entry - stop);
  const reward = Math.abs(exit - entry);
  let rr = risk > 0 ? reward / risk : 0;
  if (rr < 1.6 && risk > 0) {
    const needed = 1.7 * risk;
    exit = side === "long" ? entry + needed : entry - needed;
    rr = 1.7;
  }

  if (side === "long") {
    stop = Math.min(stop, entry * 0.999);
    exit = Math.max(exit, entry * 1.004);
  } else {
    stop = Math.max(stop, entry * 1.001);
    exit = Math.min(exit, entry * 0.996);
  }

  if (exit <= 0) {
    exit = side === "long" ? entry * 1.04 : entry * 0.96;
  }

  const exitPct = ((exit - entry) / entry) * 100 * (side === "long" ? 1 : -1);
  const stopPct = ((stop - entry) / entry) * 100 * (side === "long" ? -1 : 1);
  const horizonLabel = horizon === "short" ? "hours to a few days" : "up to ~1 month";
  const exitNote = `Take profit at ${formatPrice(exit)} (~${exitPct.toFixed(1)}% from entry). Hard stop at ${formatPrice(stop)} (~${stopPct.toFixed(1)}% risk). Horizon: ${horizonLabel}. Isolated margin.`;

  return {
    entry: roundPrice(entry),
    exit: roundPrice(exit),
    stop: roundPrice(stop),
    riskReward: Number(rr.toFixed(2)),
    entryNote,
    exitNote,
  };
}

function formatUsd(n: number) {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(0)}K`;
  return `$${n.toFixed(0)}`;
}

function toSignal(
  side: Side,
  horizon: Horizon,
  ticker: TickerSnapshot,
  tech: Technicals,
  score: number,
  reasons: string[],
  news: ReturnType<typeof newsForTicker>,
): PositionSignal {
  const levels = planLevels(side, horizon, ticker, tech);
  const pricedReasons = [
    ...reasons,
    `Enter ${side.toUpperCase()} at ${formatPrice(levels.entry)} USDT. ${levels.entryNote}`,
    `Exit (take profit) at ${formatPrice(levels.exit)} USDT. Stop / invalidation at ${formatPrice(levels.stop)} USDT. Reward/risk ≈ ${levels.riskReward.toFixed(1)}R. ${levels.exitNote}`,
  ];
  return {
    id: `${ticker.symbol}-${horizon}-${side}`,
    side,
    horizon,
    symbol: ticker.symbol,
    pair: `${ticker.base}/${ticker.quote}`,
    base: ticker.base,
    quote: ticker.quote,
    category: ticker.category,
    lastPrice: ticker.lastPrice,
    change24h: ticker.priceChangePercent,
    quoteVolume: ticker.quoteVolume,
    score,
    confidence: Math.round(clamp(52 + Math.abs(score) * 0.95, 55, 93)),
    technicals: tech,
    levels,
    reasons: pricedReasons,
    relatedNews: news,
    binanceUrl: binanceFuturesUrl(ticker.symbol),
  };
}

function bySetupQuality(a: PositionSignal, b: PositionSignal) {
  if (b.confidence !== a.confidence) return b.confidence - a.confidence;
  return Math.abs(b.score) - Math.abs(a.score);
}

type Scored = {
  ticker: TickerSnapshot;
  tech: Technicals;
  score: number;
  reasons: string[];
};

function balancedTake(rows: Scored[], limit = 6) {
  const memes = rows.filter((s) => s.ticker.category === "memecoin");
  const alts = rows.filter((s) => s.ticker.category === "altcoin");
  const picked: Scored[] = [];
  const seen = new Set<string>();
  const push = (item: Scored) => {
    if (seen.has(item.ticker.symbol)) return;
    seen.add(item.ticker.symbol);
    picked.push(item);
  };
  for (const item of memes.slice(0, 4)) push(item);
  for (const item of alts.slice(0, 3)) push(item);
  for (const item of rows) {
    if (picked.length >= limit) break;
    push(item);
  }
  return picked.slice(0, limit);
}

function pickSide(horizon: Horizon, scored: Scored[]) {
  const byLong = [...scored].sort((a, b) => b.score - a.score);
  const byShort = [...scored].sort((a, b) => a.score - b.score);
  const longs = balancedTake(byLong.filter((s) => s.score >= 12));
  const shorts = balancedTake(byShort.filter((s) => s.score <= -12));

  const used = new Set<string>();
  const out: PositionSignal[] = [];

  for (const s of longs) {
    used.add(s.ticker.symbol);
    out.push(toSignal("long", horizon, s.ticker, s.tech, s.score, s.reasons, []));
  }
  for (const s of shorts) {
    if (used.has(s.ticker.symbol)) continue;
    out.push(toSignal("short", horizon, s.ticker, s.tech, s.score, s.reasons, []));
  }
  return out;
}

export async function generateSignals(force = false): Promise<SignalResponse> {
  if (!force && cache && cache.expires > Date.now()) return cache.value;

  const warnings: string[] = [];
  const all = await fetchFuturesUniverse();
  const btc = findTicker(all, "BTC");
  const eth = findTicker(all, "ETH");
  const universe = selectUniverse(all, 42);
  const news = await scrapeNews(universe.map((u) => u.base));

  const klinePacks = await mapPool(universe, 6, async (ticker) => {
    try {
      const [hourly, daily] = await Promise.all([
        fetchKlines(ticker.symbol, "1h", 80),
        fetchKlines(ticker.symbol, "1d", 45),
      ]);
      return { ticker, hourly, daily };
    } catch {
      return { ticker, hourly: [] as Kline[], daily: [] as Kline[] };
    }
  });

  const failed = klinePacks.filter((p) => p.hourly.length < 30).length;
  if (failed) warnings.push(`Skipped ${failed} pairs that did not return enough candles.`);

  const btcChange = btc?.priceChangePercent ?? null;
  const shortScored = [];
  const swingScored = [];

  for (const pack of klinePacks) {
    if (pack.hourly.length < 30) continue;
    const tech = buildTechnicals(pack.hourly, pack.daily, pack.ticker);
    const nScore = newsScore(news, pack.ticker.base);
    const short = scoreHorizon("short", pack.ticker, tech, nScore, btcChange);
    const swing = scoreHorizon("swing", pack.ticker, tech, nScore, btcChange);
    shortScored.push({ ticker: pack.ticker, tech, ...short });
    swingScored.push({ ticker: pack.ticker, tech, ...swing });
  }

  const shortPicks = pickSide("short", shortScored);
  const swingPicks = pickSide("swing", swingScored);
  const allPicks = [...shortPicks, ...swingPicks].map((p) => ({
    ...p,
    relatedNews: newsForTicker(news, p.base),
  }));

  const value: SignalResponse = {
    generatedAt: new Date().toISOString(),
    market: {
      btcChange24h: btcChange,
      ethChange24h: eth?.priceChangePercent ?? null,
      coinsScanned: universe.length,
      newsCount: news.length,
    },
    longs: allPicks.filter((p) => p.side === "long").sort(bySetupQuality),
    shorts: allPicks.filter((p) => p.side === "short").sort(bySetupQuality),
    news,
    warnings,
  };

  cache = { expires: Date.now() + CACHE_MS, value };
  return value;
}

export class PairLookupError extends Error {
  status: number;
  constructor(message: string, status = 404) {
    super(message);
    this.name = "PairLookupError";
    this.status = status;
  }
}

export async function analyzePair(query: string): Promise<PairAnalysis> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new PairLookupError("Enter a Binance USDT-M perpetual such as PEPE, WIF/USDT, or 1000PEPEUSDT.", 400);
  }

  const all = await fetchFuturesUniverse();
  const ticker = resolveFuturesPair(all, trimmed);
  if (!ticker) {
    throw new PairLookupError(
      `No Binance USDT-M perpetual matched “${trimmed}”. Try the futures symbol (PEPE, DOGEUSDT, 1000SHIB). Spot-only coins are not listed.`,
      404,
    );
  }

  const btc = findTicker(all, "BTC");
  const btcChange = btc?.priceChangePercent ?? null;
  const newsBases = [...new Set([ticker.base, stripContractMultiplier(ticker.base)])];

  const [hourly, daily, news] = await Promise.all([
    fetchKlines(ticker.symbol, "1h", 80),
    fetchKlines(ticker.symbol, "1d", 45),
    scrapeNews(newsBases),
  ]);

  if (hourly.length < 30) {
    throw new PairLookupError(
      `${ticker.symbol} did not return enough futures candles to analyze.`,
      502,
    );
  }

  const tech = buildTechnicals(hourly, daily, ticker);
  const nScore = newsScore(news, ticker.base);
  const related = [
    ...newsForTicker(news, ticker.base),
    ...newsForTicker(news, stripContractMultiplier(ticker.base)),
  ].filter(
    (item, i, arr) => arr.findIndex((n) => n.title === item.title && n.url === item.url) === i,
  );
  const short = scoreHorizon("short", ticker, tech, nScore, btcChange);
  const swing = scoreHorizon("swing", ticker, tech, nScore, btcChange);
  const shortSide: Side = short.score >= 0 ? "long" : "short";
  const swingSide: Side = swing.score >= 0 ? "long" : "short";

  const expectedSymbol = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const expected =
    expectedSymbol.endsWith("USDT") ? expectedSymbol : `${expectedSymbol}USDT`;
  const note =
    ticker.symbol !== expected
      ? `Matched the listed USDT-M perpetual ${ticker.symbol} (the leverage contract for this coin).`
      : null;

  const setups = [
    toSignal(shortSide, "short", ticker, tech, short.score, short.reasons, related),
    toSignal(swingSide, "swing", ticker, tech, swing.score, swing.reasons, related),
  ].sort(bySetupQuality);

  return {
    query: trimmed,
    resolvedSymbol: ticker.symbol,
    note,
    generatedAt: new Date().toISOString(),
    setups,
  };
}
