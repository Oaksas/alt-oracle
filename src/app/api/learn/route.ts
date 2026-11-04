import { getPolicy } from "@/lib/engine/policy";
import { learnFromHistory } from "@/lib/engine/learn";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  return Response.json(getPolicy());
}

export async function POST() {
  try {
    const policy = await learnFromHistory();
    return Response.json(policy);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Learn failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
