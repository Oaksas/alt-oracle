import { generateSignals } from "@/lib/signals";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const force = searchParams.get("refresh") === "1";
  try {
    const data = await generateSignals(force);
    return Response.json(data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Signal engine failed";
    return Response.json({ error: message }, { status: 502 });
  }
}
