import { mergeJournal, type StoredTrade } from "@/lib/engine/journal-store";
import { learnFromHistory } from "@/lib/engine/learn";
import type { Horizon, Setup, SetupType, Side, Tier } from "@/lib/engine/types";

export const dynamic = "force-dynamic";

type Incoming = {
  id: string;
  symbol: string;
  side: Side;
  horizon: Horizon;
  score: number;
  tier: Tier;
  setup?: Setup;
  factorValues?: number[] | null;
  statusAtSignal?: string;
  signalTime: number;
  result?: StoredTrade["result"];
  checkedAt?: number | null;
};

function toStored(e: Incoming): StoredTrade | null {
  if (!e?.id || !e.setup) return null;
  return {
    id: e.id,
    symbol: e.symbol,
    side: e.side,
    horizon: e.horizon,
    score: e.score,
    tier: e.tier,
    type: (e.setup.type ?? "pullback") as SetupType,
    setup: e.setup,
    factorValues: e.factorValues ?? null,
    statusAtSignal: e.statusAtSignal ?? "wait",
    signalTime: e.signalTime,
    result: e.result ?? null,
    checkedAt: e.checkedAt ?? null,
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { entries?: Incoming[]; learn?: boolean };
    const incoming = (body.entries ?? []).map(toStored).filter((t): t is StoredTrade => t != null);
    const trades = await mergeJournal(incoming);
    const policy = body.learn === true ? await learnFromHistory() : null;
    return Response.json({ stored: trades.length, closed: trades.filter((t) => t.result?.state === "closed").length, policy });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Journal sync failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
