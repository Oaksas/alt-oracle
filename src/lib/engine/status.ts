import type { LiveStatus, Setup, Side } from "./types";

/** Where the live price sits relative to a plan. Shared by the server and the browser. */
export function liveStatus(side: Side, setup: Setup, price: number): LiveStatus {
  const risk = Math.abs(setup.entry - setup.stop);
  if (!Number.isFinite(price) || price <= 0 || risk <= 0) return "wait";
  if (side === "long") {
    if (price <= setup.stop) return "invalid";
    if (price > setup.entry + 0.6 * risk) return "missed";
    if (price >= setup.entryLow && price <= setup.entryHigh) return "enter";
    return "wait";
  }
  if (price >= setup.stop) return "invalid";
  if (price < setup.entry - 0.6 * risk) return "missed";
  if (price <= setup.entryHigh && price >= setup.entryLow) return "enter";
  return "wait";
}

export function rMultiple(side: Side, entry: number, stop: number, price: number) {
  const risk = Math.abs(entry - stop);
  if (risk <= 0) return 0;
  return side === "long" ? (price - entry) / risk : (entry - price) / risk;
}

export function formatPrice(price: number) {
  if (!Number.isFinite(price)) return "—";
  if (price >= 1000) return price.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString("en-US", { maximumFractionDigits: 4 });
  if (price >= 0.01) return price.toFixed(5);
  return price.toPrecision(4);
}
