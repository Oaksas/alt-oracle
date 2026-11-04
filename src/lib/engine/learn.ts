import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BacktestResponse } from "./backtest";
import { THRESHOLDS, WEIGHTS } from "./config";
import { loadJournal, type StoredTrade } from "./journal-store";
import { IDENTITY_POLICY, POLICY_PATH, invalidatePolicyCache, sliceKey, type LearnedPolicy, type SliceKey } from "./policy";
import type { FactorKey, Horizon, SetupType, Side } from "./types";

const BACKTEST_PATH = path.join(process.cwd(), "data", "last-backtest.json");
const FACTORS = Object.keys(WEIGHTS) as FactorKey[];

export async function saveBacktest(data: BacktestResponse) {
  await mkdir(path.dirname(BACKTEST_PATH), { recursive: true });
  await writeFile(BACKTEST_PATH, JSON.stringify(data));
}

async function loadBacktest(): Promise<BacktestResponse | null> {
  try {
    return JSON.parse(await readFile(BACKTEST_PATH, "utf8")) as BacktestResponse;
  } catch {
    return null;
  }
}

function avg(xs: number[]) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function sliceOf(t: StoredTrade): SliceKey {
  return sliceKey(t.horizon, t.side, t.type);
}

function closedOf(trades: StoredTrade[]) {
  return trades.filter((t) => t.result && t.result.state === "closed" && Number.isFinite(t.result.r));
}

/**
 * Turn closed forward-test trades and the last walk-forward backtest into a small
 * overlay: which setup slices to skip, how to reweight factors, and where the
 * high-priority cutoff should sit. Caps every change so a short lucky streak
 * cannot rewrite the book.
 */
export function computePolicy(trades: StoredTrade[], backtest: BacktestResponse | null): LearnedPolicy {
  const notes: string[] = [];
  const closed = closedOf(trades);
  const weightScale = { ...IDENTITY_POLICY.weightScale };
  const disabledSlices: SliceKey[] = [];
  const sliceMinScore: LearnedPolicy["sliceMinScore"] = {};
  let minHigh = THRESHOLDS.high;
  let minWatch = THRESHOLDS.watch;
  let backtestTrades = 0;

  if (backtest) {
    for (const horizon of ["short", "swing"] as Horizon[]) {
      const h = backtest.horizons[horizon];
      if (!h) continue;
      const highBucket = h.buckets.find((b) => b.minScore === THRESHOLDS.high) ?? h.buckets.find((b) => b.minScore >= THRESHOLDS.watch);
      if (highBucket) backtestTrades += highBucket.trades;

      for (const [key, st] of Object.entries(h.byType)) {
        const [side, type] = key.split("-") as [Side, SetupType];
        if (st.trades >= 25 && st.avgR < -0.05) {
          const sk = `${horizon}-${side}-${type}` as SliceKey;
          if (!disabledSlices.includes(sk)) {
            disabledSlices.push(sk);
            notes.push(`Disabled ${horizon} ${side} ${type} (backtest ${st.avgR.toFixed(2)}R over ${st.trades} trades).`);
          }
        }
      }

      const positive = [...h.buckets].filter((b) => b.trades >= 20 && b.avgR > 0).sort((a, b) => b.avgR - a.avgR);
      if (positive[0] && positive[0].minScore > minHigh) {
        minHigh = Math.min(88, positive[0].minScore);
        notes.push(`${horizon}: high-priority cutoff ${minHigh} — first bucket with positive expectancy (${positive[0].avgR.toFixed(2)}R, n=${positive[0].trades}).`);
      }

      for (const side of ["long", "short"] as Side[]) {
        const edge = h.factorEdge[side] ?? [];
        edge.forEach((e, i) => {
          const k = FACTORS[i];
          if (!k) return;
          const d = e.highR - e.lowR;
          if (d > 0.12) weightScale[k] = Math.min(1.6, weightScale[k] * 1.12);
          else if (d < -0.08) weightScale[k] = Math.max(0.55, weightScale[k] * 0.88);
        });
      }
    }
  }

  if (closed.length >= 12) {
    const bySlice = new Map<SliceKey, number[]>();
    const byHs = new Map<string, { r: number[]; scores: number[] }>();
    for (const t of closed) {
      const sk = sliceOf(t);
      bySlice.set(sk, [...(bySlice.get(sk) ?? []), t.result!.r]);
      const hs = `${t.horizon}-${t.side}`;
      const row = byHs.get(hs) ?? { r: [], scores: [] };
      row.r.push(t.result!.r);
      row.scores.push(t.score);
      byHs.set(hs, row);
    }
    for (const [sk, rs] of bySlice) {
      if (rs.length >= 8 && avg(rs) < -0.08) {
        if (!disabledSlices.includes(sk)) {
          disabledSlices.push(sk);
          notes.push(`Disabled ${sk.replaceAll("-", " ")} from forward journal (${avg(rs).toFixed(2)}R, n=${rs.length}).`);
        }
      }
    }
    for (const [hs, row] of byHs) {
      if (row.r.length < 10) continue;
      const paired = row.scores.map((s, i) => ({ s, r: row.r[i] })).sort((a, b) => a.s - b.s);
      let best = THRESHOLDS.watch;
      let bestAvg = -Infinity;
      for (const cut of [60, 65, 68, 72, 75, 78, 82, 85]) {
        const sub = paired.filter((p) => p.s >= cut);
        if (sub.length < 6) continue;
        const a = avg(sub.map((p) => p.r));
        if (a > bestAvg) {
          bestAvg = a;
          best = cut;
        }
      }
      if (bestAvg > 0 && best > THRESHOLDS.watch) {
        sliceMinScore[hs as `${Horizon}-${Side}`] = best;
        notes.push(`Raise ${hs.replace("-", " ")} minimum score to ${best} (forward ${bestAvg.toFixed(2)}R).`);
      }
    }

    const withFv = closed.filter((t) => t.factorValues && t.factorValues.length === FACTORS.length);
    if (withFv.length >= 15) {
      FACTORS.forEach((k, i) => {
        const sorted = [...withFv].sort((a, b) => (a.factorValues![i] ?? 0) - (b.factorValues![i] ?? 0));
        const third = Math.max(1, Math.floor(sorted.length / 3));
        const low = avg(sorted.slice(0, third).map((t) => t.result!.r));
        const high = avg(sorted.slice(-third).map((t) => t.result!.r));
        const d = high - low;
        if (d > 0.1) {
          weightScale[k] = Math.min(1.7, weightScale[k] * 1.15);
          notes.push(`Upweight ${k}: high-factor trades ${high.toFixed(2)}R vs low ${low.toFixed(2)}R.`);
        } else if (d < -0.1) {
          weightScale[k] = Math.max(0.5, weightScale[k] * 0.85);
          notes.push(`Downweight ${k}: it was anti-predictive in the journal (${d.toFixed(2)}R gap).`);
        }
      });
    }
    const net = avg(closed.map((t) => t.result!.r));
    notes.unshift(`Forward book: ${closed.length} closed, ${((closed.filter((t) => t.result!.r > 0).length / closed.length) * 100).toFixed(0)}% wins, ${net >= 0 ? "+" : ""}${net.toFixed(2)}R avg.`);
  } else {
    notes.unshift(
      closed.length
        ? `Only ${closed.length} closed forward trades — not enough to move weights. Keep the desk open; the learner needs ~12 closed fills.`
        : "No closed journal trades yet. Auto-track high-priority signals and leave the desk running; or run a backtest so the learner has a walk-forward prior.",
    );
  }

  if (!disabledSlices.length && backtestTrades === 0 && closed.length < 12) {
    minHigh = THRESHOLDS.high;
    minWatch = THRESHOLDS.watch;
  } else if (minHigh - minWatch < 6) {
    minWatch = Math.max(55, minHigh - 10);
  }

  const uniqueNotes = [...new Set(notes)].slice(0, 12);
  return {
    updatedAt: new Date().toISOString(),
    journalClosed: closed.length,
    backtestTrades,
    notes: uniqueNotes,
    weightScale,
    disabledSlices,
    minHigh,
    minWatch,
    sliceMinScore,
  };
}

export async function learnFromHistory() {
  const [trades, backtest] = await Promise.all([loadJournal(), loadBacktest()]);
  const policy = computePolicy(trades, backtest);
  await mkdir(path.dirname(POLICY_PATH), { recursive: true });
  await writeFile(POLICY_PATH, JSON.stringify(policy, null, 2));
  invalidatePolicyCache();
  return policy;
}
