import { PairLookupError, analyzePair } from "@/lib/engine/scanner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  try {
    return Response.json(await analyzePair(q));
  } catch (error) {
    if (error instanceof PairLookupError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Pair analysis failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
