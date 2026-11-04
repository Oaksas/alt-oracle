import { FACTOR_LABELS, HORIZONS, INTERVAL_MS, TUNING, WEIGHTS } from "./config";
import { getPolicy, scaledWeights, sliceKey } from "./policy";
import {
  featuresAt,
  nearestObstacle,
  resistanceAbove,
  supportBelow,
  type Frame,
  type TfFeatures,
} from "./frame";
import { formatPrice, liveStatus } from "./status";
import type {
  Derivatives,
  Evaluation,
  FactorKey,
  FactorScore,
  Horizon,
  Regime,
  Setup,
  SetupType,
  Side,
  Tier,
} from "./types";

export type EvalContext = {
  horizon: Horizon;
  side: Side;
  high: Frame;
  hiIdx: number;
  mid: Frame;
  midIdx: number;
  livePrice: number;
  quoteVolume24h: number;
  fundingRate: number | null;
  deriv: Derivatives | null;
  regime: Regime;
  newsPoints: number;
  /** 0 = weakest, 1 = strongest 7-day return among liquid alts at signal time. */
  rsRank: number | null;
  minQuoteVolume: number;
  now: number | null;
  explain: boolean;
};

/** Linear map: x at `from` → 0, x at `to` → 1, clamped. Works for descending ranges too. */
export function lin(x: number, from: number, to: number) {
  if (from === to) return x >= to ? 1 : 0;
  const t = (x - from) / (to - from);
  return Math.max(0, Math.min(1, t));
}

const pct = (n: number, digits = 1) => `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;

export function tfTrend(f: TfFeatures, side: Side) {
  const s = side === "long" ? 1 : -1;
  const aboveE50 = s * (f.close - f.ema50) > 0 ? 1 : 0;
  const stack = s * (f.ema20 - f.ema50) > 0 ? 1 : 0;
  const slope = lin(s * f.ema50SlopeAtr, 0, 0.6);
  const e200 = f.ema200 == null ? 0.5 : s * (f.close - f.ema200) > 0 ? 1 : 0;
  const di = s * (f.plusDi - f.minusDi) > 0 ? 1 : 0;
  return 0.25 * aboveE50 + 0.25 * stack + 0.25 * slope + 0.15 * e200 + 0.1 * di;
}

type Plan = { setup: Setup; type: SetupType; triggerQuality: number };

function planSetup(ctx: EvalContext, m: TfFeatures): Plan | null {
  const cfg = HORIZONS[ctx.horizon];
  const s = ctx.side === "long" ? 1 : -1;
  const { atr, close, ema20 } = m;
  const tf = ctx.mid.interval;

  const brokeOut = s > 0 ? close > m.donHigh : close < m.donLow;
  const level = s > 0 ? m.donHigh : m.donLow;
  const breakoutDist = Math.abs(close - level) / atr;
  const dist = s * m.distEma20Atr;
  const bullishBar = s * (close - m.open) > 0 && (s > 0 ? m.closePos : 1 - m.closePos) > 0.55;

  let type: SetupType;
  let entryLow: number;
  let entryHigh: number;
  let entry: number;
  let trigger: string;
  let triggerQuality: number;

  if (brokeOut && breakoutDist <= TUNING.breakoutMaxAtr) {
    type = "breakout";
    entry = close;
    if (s > 0) {
      entryLow = level;
      entryHigh = close + 0.2 * atr;
    } else {
      entryLow = close - 0.2 * atr;
      entryHigh = level;
    }
    trigger = `${tf} close ${s > 0 ? "above" : "below"} the 20-bar ${s > 0 ? "high" : "low"} ${formatPrice(level)}. Enter near ${formatPrice(close)} or on a retest of ${formatPrice(level)}.`;
    triggerQuality = 1;
  } else if (dist >= -0.3 && dist <= 1.0) {
    type = "pullback";
    const near = ema20 + s * 0.35 * atr;
    const far = ema20 - s * 0.3 * atr;
    entryLow = Math.min(near, far);
    entryHigh = Math.max(near, far);
    const inZone = close >= entryLow && close <= entryHigh;
    entry = inZone ? close : ema20 + s * 0.2 * atr;
    trigger = inZone
      ? `Pullback into the rising ${tf} EMA20 (${formatPrice(ema20)}) with trend intact. Enter in the zone.`
      : `Trend intact; wait for price to pull back into the ${tf} EMA20 zone (limit near ${formatPrice(entry)}).`;
    triggerQuality = inZone ? (bullishBar ? 0.85 : 0.65) : 0.5;
  } else if (dist < -0.3) {
    type = "pullback";
    const near = ema20;
    const far = ema20 + s * 0.35 * atr;
    entryLow = Math.min(near, far);
    entryHigh = Math.max(near, far);
    entry = ema20 + s * 0.15 * atr;
    trigger = `Price slipped through the ${tf} EMA20. Only enter after a ${tf} close back ${s > 0 ? "above" : "below"} ${formatPrice(ema20)}.`;
    triggerQuality = 0.4;
  } else {
    type = "extended";
    const near = ema20;
    const far = ema20 + s * 0.5 * atr;
    entryLow = Math.min(near, far);
    entryHigh = Math.max(near, far);
    entry = ema20 + s * 0.25 * atr;
    trigger = `Move is stretched ${dist.toFixed(1)} ATR from the ${tf} EMA20. Do not chase — limit near ${formatPrice(entry)} on a pullback.`;
    triggerQuality = 0.2;
  }

  const structural =
    s > 0
      ? supportBelow(ctx.mid, ctx.midIdx, entryLow, 30)
      : resistanceAbove(ctx.mid, ctx.midIdx, entryHigh, 30);
  let riskDist = structural != null ? Math.abs(entry - structural) + 0.25 * atr : 1.8 * atr;
  riskDist = Math.max(TUNING.stopMinAtr * atr, Math.min(TUNING.stopMaxAtr * atr, riskDist));
  const stop = entry - s * riskDist;
  const tp1 = entry + s * TUNING.tp1R * riskDist;
  let tp2 = entry + s * TUNING.tp2R * riskDist;

  const obstacle = nearestObstacle(ctx.mid, ctx.midIdx, entry + s * 0.25 * riskDist, ctx.side, 150);
  const roomR = obstacle == null ? null : Math.abs(obstacle - entry) / riskDist;
  if (obstacle != null && roomR != null && roomR > TUNING.tp1R + 0.3 && roomR < TUNING.tp2R) {
    tp2 = obstacle - s * 0.1 * atr;
  }

  const riskPct = (riskDist / entry) * 100;
  const setup: Setup = {
    type,
    trigger,
    entryLow,
    entryHigh,
    entry,
    stop,
    tp1,
    tp2,
    riskPct,
    roomR,
    invalidation: `${tf} close ${s > 0 ? "below" : "above"} ${formatPrice(stop)}, or no fill within ${cfg.entryWindowHours}h.`,
    maxHoldHours: cfg.maxHoldHours,
    entryWindowHours: cfg.entryWindowHours,
  };
  return { setup, type, triggerQuality };
}

function factor(key: FactorKey, value: number, detail: string, weight = WEIGHTS[key]): FactorScore {
  const v = Math.max(0, Math.min(1, value));
  return {
    key,
    label: FACTOR_LABELS[key],
    weight,
    value: v,
    points: v * weight,
    detail,
  };
}

export function evaluate(ctx: EvalContext): Evaluation | null {
  const h = featuresAt(ctx.high, ctx.hiIdx);
  const m = featuresAt(ctx.mid, ctx.midIdx);
  if (!h || !m) return null;

  const cfg = HORIZONS[ctx.horizon];
  const policy = getPolicy();
  const w = scaledWeights(policy);
  const side = ctx.side;
  const s = side === "long" ? 1 : -1;
  const hiTf = ctx.high.interval;
  const midTf = ctx.mid.interval;
  const failed: string[] = [];

  const plan = planSetup(ctx, m);
  if (!plan) return null;
  const { setup } = plan;

  // Trend alignment
  const tHigh = tfTrend(h, side);
  const tMid = tfTrend(m, side);
  const adxQ = lin(m.adx, 12, 25);
  let trend = (0.4 * tHigh + 0.6 * tMid) * (0.7 + 0.3 * adxQ);
  const against =
    (side === "long" && ctx.regime.label === "risk-off") ||
    (side === "short" && ctx.regime.label === "risk-on");
  if (against) trend *= 0.85;
  const fTrend = factor(
    "trend",
    trend,
    `${hiTf} trend ${(tHigh * 100).toFixed(0)}/100, ${midTf} trend ${(tMid * 100).toFixed(0)}/100, ${midTf} ADX ${m.adx.toFixed(0)}${against ? `, market regime is ${ctx.regime.label} (against this side)` : ""}.`,
    w.trend,
  );

  // Momentum
  const r = side === "long" ? m.rsi : 100 - m.rsi;
  const rsiScore = r < 50 ? lin(r, 40, 50) : r <= 68 ? 1 : lin(r, 82, 68);
  const histDir = s * m.macdHist > 0;
  const histRising = s * (m.macdHist - m.macdHistPrev) > 0;
  const macdScore = histDir ? 0.6 + (histRising ? 0.4 : 0) : histRising ? 0.3 : 0;
  const rocScore = lin(s * m.rocAtr, 0, 3);
  const fMomentum = factor(
    "momentum",
    0.45 * rsiScore + 0.35 * macdScore + 0.2 * rocScore,
    `${midTf} RSI ${m.rsi.toFixed(1)}, MACD histogram ${histDir ? "with" : "against"} the trade and ${histRising ? "building" : "fading"}, 10-bar move ${(s * m.rocAtr).toFixed(1)} ATR in trade direction.`,
    w.momentum,
  );

  // Volume and price action
  const barWithSide = s * (m.close - m.open) > 0;
  const dirVol = barWithSide ? lin(m.relVol, 1.0, 2.2) : 0;
  const share = side === "long" ? m.sideVolShare : 1 - m.sideVolShare;
  const shareScore = lin(share, 0.45, 0.65);
  const closePos = side === "long" ? m.closePos : 1 - m.closePos;
  const fVolume = factor(
    "volume",
    0.35 * plan.triggerQuality + 0.25 * dirVol + 0.25 * shareScore + 0.15 * lin(closePos, 0.4, 0.85),
    `${plan.type} setup, last ${midTf} bar volume ${m.relVol.toFixed(1)}× median ${barWithSide ? "in" : "against"} trade direction, ${(share * 100).toFixed(0)}% of last-10-bar volume on ${side === "long" ? "green" : "red"} candles.`,
    w.volume,
  );

  // Open interest and order flow
  const taker = m.takerBuyRatio;
  const takerScore = side === "long" ? lin(taker, 0.48, 0.56) : lin(taker, 0.52, 0.44);
  const lookback = cfg.barsPerDay;
  const prior = ctx.mid.candles[ctx.midIdx - lookback]?.close ?? m.close;
  const priceChg = ((m.close - prior) / prior) * 100;
  let flowValue = takerScore;
  let flowDetail = `taker buys ${(taker * 100).toFixed(1)}% of ${midTf} volume (last 6 bars)`;
  const d = ctx.deriv;
  if (d && d.oiChange24h != null) {
    const oi = d.oiChange24h;
    const withTrend = s * priceChg > 0;
    let oiScore = 0.5;
    if (oi > 2) oiScore = withTrend ? lin(oi, 2, 12) * 0.5 + 0.5 : 0.1;
    else if (oi < -2) oiScore = withTrend ? 0.45 : 0.3;
    const imb = d.bookImbalance;
    const bookScore = imb == null ? 0.5 : side === "long" ? lin(imb, -0.2, 0.3) : lin(imb, 0.2, -0.3);
    flowValue = 0.4 * takerScore + 0.4 * oiScore + 0.2 * bookScore;
    flowDetail += `, open interest ${pct(oi)} in 24h while price moved ${pct(priceChg)}`;
    if (imb != null) flowDetail += `, order book ${imb >= 0 ? "bid" : "ask"}-heavy (${(imb * 100).toFixed(0)}%)`;
  }
  const fFlow = factor("flow", flowValue, `${flowDetail}.`, w.flow);

  // Funding and positioning
  const f = ctx.fundingRate == null ? 0 : ctx.fundingRate * 100;
  const fundingScore =
    side === "long"
      ? f <= 0
        ? 1
        : f <= 0.01
          ? 0.85
          : lin(f, 0.06, 0.01) * 0.75 + 0.1
      : f >= 0.03
        ? 1
        : f >= 0.01
          ? 0.6 + lin(f, 0.01, 0.03) * 0.4
          : f >= 0
            ? 0.5
            : lin(f, -0.04, 0) * 0.4 + 0.1;
  let posValue = fundingScore;
  let posDetail = `funding ${f >= 0 ? "+" : ""}${f.toFixed(4)}% per 8h`;
  if (d?.longAccount != null) {
    const la = d.longAccount;
    const lsScore = side === "long" ? lin(la, 0.75, 0.5) : lin(la, 0.45, 0.7);
    posValue = 0.6 * fundingScore + 0.4 * lsScore;
    posDetail += `, ${(la * 100).toFixed(0)}% of accounts long`;
  }
  const fPositioning = factor("positioning", posValue, `${posDetail}.`, w.positioning);

  // Volatility and entry quality
  const stretch = s * m.distEma20Atr;
  const stretchScore = lin(stretch, 3, 0.8);
  const [lo, hi] = cfg.idealRiskPct;
  const rp = setup.riskPct;
  const bandScore = rp < lo ? lin(rp, lo * 0.4, lo) : rp <= hi ? 1 : lin(rp, cfg.maxRiskPct, hi);
  const roomScore = setup.roomR == null ? 1 : lin(setup.roomR, 1.5, 3);
  const fEntry = factor(
    "entry",
    0.4 * stretchScore + 0.3 * roomScore + 0.3 * bandScore,
    `${stretch.toFixed(1)} ATR from ${midTf} EMA20, stop ${rp.toFixed(1)}% away, ${setup.roomR == null ? "no swing level in the way" : `${setup.roomR.toFixed(1)}R to the next swing level`}.`,
    w.entry,
  );

  // Liquidity
  const volScore = lin(Math.log10(Math.max(ctx.quoteVolume24h, 1)), Math.log10(ctx.minQuoteVolume), Math.log10(400e6));
  let liqValue = volScore;
  let liqDetail = `$${(ctx.quoteVolume24h / 1e6).toFixed(0)}M 24h futures volume`;
  if (d?.spreadBps != null) {
    liqValue = 0.7 * volScore + 0.3 * lin(d.spreadBps, 8, 2);
    liqDetail += `, spread ${d.spreadBps.toFixed(1)} bps`;
  }
  const fLiquidity = factor("liquidity", liqValue, `${liqDetail}.`, w.liquidity);

  const factors = [fTrend, fMomentum, fVolume, fFlow, fPositioning, fEntry, fLiquidity];
  const news = Math.max(-3, Math.min(3, s * ctx.newsPoints));
  const score = Math.max(0, Math.min(100, factors.reduce((sum, x) => sum + x.points, 0) + news));

  if (tHigh < 0.5) failed.push(`${hiTf} trend does not support a ${side}`);
  if (tMid < 0.55) failed.push(`${midTf} trend does not support a ${side}`);
  if (setup.roomR != null && setup.roomR < 1.5) failed.push(`Only ${setup.roomR.toFixed(1)}R of room before the next swing level`);
  if (setup.riskPct > cfg.maxRiskPct) failed.push(`Stop is ${setup.riskPct.toFixed(1)}% away (max ${cfg.maxRiskPct}%)`);
  if (ctx.quoteVolume24h < ctx.minQuoteVolume) failed.push("Below the liquidity floor");
  if (side === "long" ? m.rsi >= 80 : m.rsi <= 20) failed.push(`${midTf} RSI ${m.rsi.toFixed(0)} is exhausted`);
  if (side === "long" ? f >= 0.1 : f <= -0.1) failed.push("Funding is at a crowding extreme against this side");
  if (ctx.now != null && ctx.now - m.closeTime > 2 * INTERVAL_MS[midTf]) failed.push("Market data is stale");

  const key = plan.type === "extended" ? "extended" : `${side}${plan.type === "breakout" ? "Breakout" : "Pullback"}`;
  if (!TUNING.allow[key as keyof typeof TUNING.allow]) failed.push(`${side} ${plan.type} setups are disabled by the backtest results`);
  if (side === "short" && TUNING.shortNeedsRiskOff && ctx.regime.label !== "risk-off") failed.push("Shorts only when the market regime is risk-off");
  if (side === "long" && TUNING.longBlockedInRiskOff && ctx.regime.label === "risk-off") failed.push("No longs while the market regime is risk-off");
  if (ctx.rsRank != null) {
    if (side === "short" && ctx.rsRank > TUNING.rsShortMax) failed.push(`Not among the weakest alts this week (relative strength ${(ctx.rsRank * 100).toFixed(0)}th percentile)`);
    if (side === "long" && ctx.rsRank < TUNING.rsLongMin) failed.push(`Lagging the market this week (relative strength ${(ctx.rsRank * 100).toFixed(0)}th percentile)`);
    if (side === "long" && ctx.rsRank > TUNING.rsLongMax) failed.push(`Already a top performer this week (relative strength ${(ctx.rsRank * 100).toFixed(0)}th percentile) — multi-day winners have mean-reverted`);
  }
  if (m.adx < TUNING.minAdx) failed.push(`${midTf} ADX ${m.adx.toFixed(0)} is too weak for a trend trade`);
  const learnedSlice = sliceKey(ctx.horizon, side, plan.type);
  if (policy.disabledSlices.includes(learnedSlice)) {
    failed.push(`Learner turned off ${side} ${plan.type} ${ctx.horizon} after losing trades in that slice`);
  }
  const sliceFloor = policy.sliceMinScore[`${ctx.horizon}-${side}`];

  const status = liveStatus(side, setup, ctx.livePrice);
  if (status === "missed") failed.push("Price already ran more than 0.6R past the entry — do not chase");
  if (status === "invalid") failed.push("Price is through the stop");

  let tier: Tier = "none";
  if (!failed.length) {
    const highCut = sliceFloor != null ? Math.max(policy.minHigh, sliceFloor) : policy.minHigh;
    if (score >= highCut) tier = "high";
    else if (score >= policy.minWatch) tier = "watch";
  }

  const reasons: string[] = [];
  if (ctx.explain) {
    for (const x of factors) {
      reasons.push(`${x.label} ${x.points.toFixed(1)}/${x.weight}: ${x.detail}`);
    }
    if (news !== 0) reasons.push(`News overlay ${news > 0 ? "+" : ""}${news.toFixed(1)} from matching headlines.`);
    reasons.push(`Entry: ${setup.trigger}`);
    reasons.push(
      `Plan: entry ${formatPrice(setup.entry)}, stop ${formatPrice(setup.stop)} (${setup.riskPct.toFixed(1)}%), TP1 ${formatPrice(setup.tp1)} (${TUNING.tp1R}R, take half and move stop to entry), TP2 ${formatPrice(setup.tp2)}. Max hold ${setup.maxHoldHours >= 48 ? `${Math.round(setup.maxHoldHours / 24)} days` : `${setup.maxHoldHours}h`}.`,
    );
    reasons.push(`Invalidation: ${setup.invalidation}`);
    for (const g of failed) reasons.push(`No-trade filter: ${g}.`);
  }

  return {
    side,
    horizon: ctx.horizon,
    score: Math.round(score * 10) / 10,
    tier,
    factors,
    failedGates: failed,
    setup,
    status,
    reasons,
  };
}

export function regimeFrom(btcHigh: TfFeatures | null, btcMid: TfFeatures | null, breadth: number | null): Regime {
  if (!btcHigh || !btcMid) return { label: "neutral", btcTrend: 0, breadth };
  const up = 0.5 * tfTrend(btcHigh, "long") + 0.5 * tfTrend(btcMid, "long");
  const down = 0.5 * tfTrend(btcHigh, "short") + 0.5 * tfTrend(btcMid, "short");
  const btcTrend = up - down;
  let label: Regime["label"] = "neutral";
  if (btcTrend >= 0.35 && (breadth == null || breadth >= 0.5)) label = "risk-on";
  else if (btcTrend <= -0.35 && (breadth == null || breadth <= 0.5)) label = "risk-off";
  return { label, btcTrend, breadth };
}
