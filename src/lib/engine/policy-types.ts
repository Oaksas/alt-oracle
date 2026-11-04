import type { FactorKey, Horizon, SetupType, Side } from "./types";

export type SliceKey = `${Horizon}-${Side}-${SetupType}`;

export type LearnedPolicy = {
  updatedAt: string;
  journalClosed: number;
  backtestTrades: number;
  notes: string[];
  weightScale: Record<FactorKey, number>;
  disabledSlices: SliceKey[];
  minHigh: number;
  minWatch: number;
  sliceMinScore: Partial<Record<`${Horizon}-${Side}`, number>>;
};
