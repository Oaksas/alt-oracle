import { cached } from "@/lib/binance";
import { scanMarket } from "@/lib/engine/scanner";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

let lastScan = 0;

export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.get("refresh") === "1";
  try {
    // Klines are cached until candle close, so a forced rescan only refetches tickers, derivatives and news.
    if (force && Date.now() - lastScan > 10_000) lastScan = 0;
    const data = await cached(
      `scan:${lastScan}`,
      async () => {
        const res = await scanMarket();
        lastScan = Date.now();
        return res;
      },
      () => Date.now() + 45_000,
    );
    return Response.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Signal engine failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
