import type { SteerRequest } from "@/types/api";
import { steerLiveTurn } from "@/lib/codex/live-turns";
import { InteractionError } from "@/lib/codex/interactions";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let body: SteerRequest;
  try { body = await request.json(); }
  catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  try {
    await steerLiveTurn(body);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, {
      status: error instanceof InteractionError ? error.status : 500,
    });
  }
}
