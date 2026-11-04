import { cached } from "@/lib/binance";
import { runBacktest } from "@/lib/engine/backtest";
import { TUNING } from "@/lib/engine/config";
import { learnFromHistory, saveBacktest } from "@/lib/engine/learn";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const fresh = params.get("fresh");
  const overrides = process.env.NODE_ENV !== "production" ? params.get("tune") : null;
  const n = Math.min(80, Math.max(10, Number(params.get("n")) || 30));
  try {
    const data = await cached(`backtest:${n}:${fresh ?? ""}:${overrides ?? ""}`, () => withTuning(overrides, () => runBacktest(n)), () => Date.now() + 60 * 60_000);
    await saveBacktest(data).catch(() => undefined);
    if (!overrides) await learnFromHistory().catch(() => undefined);
    return Response.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Backtest failed";
    return Response.json({ error: message }, { status: 502 });
  }
}

async function withTuning<T>(json: string | null, fn: () => Promise<T>) {
  if (!json) return fn();
  const saved = structuredClone(TUNING);
  const patch = JSON.parse(json) as Partial<typeof TUNING>;
  Object.assign(TUNING, patch, { allow: { ...TUNING.allow, ...patch.allow } });
  try {
    return await fn();
  } finally {
    Object.assign(TUNING, saved);
  }
}
