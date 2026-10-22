import { fetchKlinesSince, mapPool } from "@/lib/binance";
import { simulateTrade, type TradeResult } from "@/lib/engine/simulate";
import type { LiveStatus, Setup, Side } from "@/lib/engine/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Item = { id: string; symbol: string; side: Side; setup: Setup; statusAtSignal: LiveStatus; signalTime: number };

export async function POST(request: Request) {
  let items: Item[];
  try {
    const body = (await request.json()) as { items?: Item[] };
    items = (body.items ?? []).slice(0, 60);
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const now = Date.now();
  const results: Record<string, TradeResult | { error: string }> = {};
  await mapPool(items, 6, async (it) => {
    try {
      if (!/^[A-Z0-9]+USDT$/.test(it.symbol) || !it.setup) throw new Error("Bad item");
      const spanH = it.setup.entryWindowHours + it.setup.maxHoldHours;
      // 15m bars give finer stop/target ordering; 1500 of them cover 15 days.
      const interval = spanH <= 360 ? "15m" : "1h";
      const bars = await fetchKlinesSince(it.symbol, interval, it.signalTime);
      results[it.id] = simulateTrade({ ...it, bars, now });
    } catch (error) {
      results[it.id] = { error: error instanceof Error ? error.message : "Failed" };
    }
  });
  return Response.json({ time: now, results });
}
