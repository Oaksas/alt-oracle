import { fetchPremium } from "@/lib/binance";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const wanted = new URL(request.url).searchParams.get("symbols");
  const filter = wanted ? new Set(wanted.split(",")) : null;
  try {
    const premium = await fetchPremium();
    const prices: Record<string, number> = {};
    for (const p of premium) {
      if (filter && !filter.has(p.symbol)) continue;
      const v = Number(p.markPrice);
      if (v > 0) prices[p.symbol] = v;
    }
    return Response.json({ time: Date.now(), prices });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Price feed failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
