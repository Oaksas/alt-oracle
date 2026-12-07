import { fetchStockUniverse } from "@/lib/binance";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const stocks = await fetchStockUniverse();
    stocks.sort((a, b) => b.priceChangePercent - a.priceChangePercent || b.quoteVolume - a.quoteVolume);
    return Response.json({ generatedAt: new Date().toISOString(), stocks });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Stock universe failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
