import { bustCache, cached } from "@/lib/binance";
import { scanStretch } from "@/lib/engine/stretch";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.get("refresh") === "1";
  try {
    if (fresh) bustCache("stretch");
    const data = await cached("stretch", () => scanStretch(), () => Date.now() + 8 * 60_000);
    return Response.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Stretch scan failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
