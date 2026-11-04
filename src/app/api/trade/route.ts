import { BrokerError } from "@/lib/broker/client";
import { closePosition, placeSetup } from "@/lib/broker/trade";
import type { PlaceRequest } from "@/lib/broker/types";
import type { Setup, Side } from "@/lib/engine/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function isSetup(v: unknown): v is Setup {
  if (!v || typeof v !== "object") return false;
  const s = v as Setup;
  return [s.entry, s.stop, s.tp1, s.entryLow, s.entryHigh].every((n) => typeof n === "number" && Number.isFinite(n));
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as PlaceRequest;
    if (!body?.symbol || (body.side !== "long" && body.side !== "short") || !isSetup(body.setup)) {
      return Response.json({ error: "Need symbol, side, and a full setup (entry, stop, tp1)." }, { status: 400 });
    }
    const result = await placeSetup({
      symbol: String(body.symbol).toUpperCase(),
      side: body.side as Side,
      setup: body.setup,
      status: body.status,
      livePrice: body.livePrice,
      equity: Number(body.equity),
      riskPct: Number(body.riskPct),
      confirmLive: body.confirmLive === true,
    });
    return Response.json(result);
  } catch (error) {
    const status = error instanceof BrokerError ? error.status : 502;
    const message = error instanceof Error ? error.message : "Order failed";
    return Response.json({ error: message }, { status });
  }
}

export async function DELETE(request: Request) {
  try {
    const body = (await request.json()) as { symbol?: string; confirmLive?: boolean };
    if (!body?.symbol) return Response.json({ error: "Need symbol." }, { status: 400 });
    const result = await closePosition(String(body.symbol).toUpperCase(), body.confirmLive === true);
    return Response.json(result);
  } catch (error) {
    const status = error instanceof BrokerError ? error.status : 502;
    const message = error instanceof Error ? error.message : "Close failed";
    return Response.json({ error: message }, { status });
  }
}
