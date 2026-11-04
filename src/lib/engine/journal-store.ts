import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Horizon, Setup, SetupType, Side, Tier } from "./types";

export type StoredTrade = {
  id: string;
  symbol: string;
  side: Side;
  horizon: Horizon;
  score: number;
  tier: Tier;
  type: SetupType;
  setup: Setup;
  factorValues: number[] | null;
  statusAtSignal: string;
  signalTime: number;
  result: {
    state: string;
    r: number;
    tp1Hit: boolean;
    exitReason: string | null;
  } | null;
  checkedAt: number | null;
};

const FILE = path.join(process.cwd(), "data", "forward-journal.json");

export async function loadJournal(): Promise<StoredTrade[]> {
  try {
    const raw = await readFile(FILE, "utf8");
    const parsed = JSON.parse(raw) as { trades?: StoredTrade[] };
    return Array.isArray(parsed.trades) ? parsed.trades : [];
  } catch {
    return [];
  }
}

export async function mergeJournal(incoming: StoredTrade[]) {
  const cur = await loadJournal();
  const map = new Map(cur.map((t) => [t.id, t]));
  for (const t of incoming) {
    if (!t?.id) continue;
    const prev = map.get(t.id);
    map.set(t.id, prev ? { ...prev, ...t, result: t.result ?? prev.result, factorValues: t.factorValues ?? prev.factorValues } : t);
  }
  const trades = [...map.values()].sort((a, b) => b.signalTime - a.signalTime).slice(0, 4000);
  await mkdir(path.dirname(FILE), { recursive: true });
  await writeFile(FILE, JSON.stringify({ updatedAt: new Date().toISOString(), trades }, null, 2));
  return trades;
}
