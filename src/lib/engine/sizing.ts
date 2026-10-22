/** Maintenance margin + liquidation fee buffer, as % of price, for liquidation-distance estimates. */
const LIQ_BUFFER_PCT = 0.6;

export type Sizing = {
  riskAmount: number;
  quantity: number;
  notional: number;
  maxLeverage: number;
  margin: number;
  marginExceedsEquity: boolean;
};

/**
 * Size so that hitting the stop loses exactly `riskPct` of equity.
 * Max leverage keeps the isolated-margin liquidation price ~1.5× further away than the stop.
 */
export function sizePosition(equity: number, riskPct: number, entry: number, stop: number): Sizing | null {
  const dist = Math.abs(entry - stop);
  if (!(equity > 0) || !(riskPct > 0) || !(dist > 0) || !(entry > 0)) return null;
  const riskAmount = (equity * riskPct) / 100;
  const quantity = riskAmount / dist;
  const notional = quantity * entry;
  const stopPct = (dist / entry) * 100;
  const maxLeverage = Math.max(1, Math.min(50, Math.floor(100 / (1.5 * stopPct + LIQ_BUFFER_PCT))));
  const margin = notional / maxLeverage;
  return { riskAmount, quantity, notional, maxLeverage, margin, marginExceedsEquity: margin > equity };
}
