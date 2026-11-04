import { BrokerError } from "@/lib/broker/client";
import { getAccount } from "@/lib/broker/trade";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await getAccount();
    return Response.json(data);
  } catch (error) {
    const status = error instanceof BrokerError ? error.status : 502;
    const message = error instanceof Error ? error.message : "Account request failed";
    return Response.json({ error: message }, { status });
  }
}
