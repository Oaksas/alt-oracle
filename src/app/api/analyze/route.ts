import { analyzePair, PairLookupError } from "@/lib/signals";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  try {
    const data = await analyzePair(q);
    return Response.json(data);
  } catch (error) {
    if (error instanceof PairLookupError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Pair analysis failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
