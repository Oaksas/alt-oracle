import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { THRESHOLDS, WEIGHTS } from "./config";
import type { FactorKey, Horizon, SetupType, Side } from "./types";
import type { LearnedPolicy, SliceKey } from "./policy-types";

export type { LearnedPolicy, SliceKey } from "./policy-types";
export const POLICY_PATH = path.join(process.cwd(), "data", "learned-policy.json");

const FACTORS = Object.keys(WEIGHTS) as FactorKey[];

export const IDENTITY_POLICY: LearnedPolicy = {
  updatedAt: "",
  journalClosed: 0,
  backtestTrades: 0,
  notes: ["No learned overlay yet — using the v2.1 base rules."],
  weightScale: Object.fromEntries(FACTORS.map((k) => [k, 1])) as Record<FactorKey, number>,
  disabledSlices: [],
  minHigh: THRESHOLDS.high,
  minWatch: THRESHOLDS.watch,
  sliceMinScore: {},
};

let ignoreLearn = 0;
let memo: { at: number; value: LearnedPolicy } | null = null;

export function withoutLearn<T>(fn: () => T): T {
  ignoreLearn++;
  try {
    return fn();
  } finally {
    ignoreLearn--;
  }
}

export async function withoutLearnAsync<T>(fn: () => Promise<T>): Promise<T> {
  ignoreLearn++;
  try {
    return await fn();
  } finally {
    ignoreLearn--;
  }
}

export function getPolicy(): LearnedPolicy {
  if (ignoreLearn > 0) return IDENTITY_POLICY;
  const now = Date.now();
  if (memo && now - memo.at < 15_000) return memo.value;
  let value = IDENTITY_POLICY;
  try {
    if (existsSync(POLICY_PATH)) {
      const raw = JSON.parse(readFileSync(POLICY_PATH, "utf8")) as LearnedPolicy;
      if (raw && raw.weightScale) value = { ...IDENTITY_POLICY, ...raw, weightScale: { ...IDENTITY_POLICY.weightScale, ...raw.weightScale } };
    }
  } catch {
    value = IDENTITY_POLICY;
  }
  memo = { at: now, value };
  return value;
}

export function invalidatePolicyCache() {
  memo = null;
}

export function scaledWeights(policy: LearnedPolicy): Record<FactorKey, number> {
  const raw = FACTORS.map((k) => Math.max(0.4, Math.min(1.8, policy.weightScale[k] ?? 1)) * WEIGHTS[k]);
  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(FACTORS.map((k, i) => [k, (raw[i] / sum) * 100])) as Record<FactorKey, number>;
}

export function sliceKey(horizon: Horizon, side: Side, type: SetupType): SliceKey {
  return `${horizon}-${side}-${type}`;
}
