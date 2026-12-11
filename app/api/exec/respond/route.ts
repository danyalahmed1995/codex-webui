import { NextRequest } from "next/server";
import type { UserInputResponseRequest } from "@/types/api";
import { InteractionError, submitInteraction } from "@/lib/codex/interactions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  let body: UserInputResponseRequest;
  try { body = await request.json(); }
  catch { return Response.json({ error: "invalid json body" }, { status: 400 }); }
  if (!body || typeof body.interactionId !== "string" || !body.interactionId ||
      (body.text === undefined && body.answers === undefined)) {
    return Response.json({ error: "interactionId and answer are required" }, { status: 400 });
  }
  try {
    await submitInteraction(body);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, {
      status: error instanceof InteractionError ? error.status : 500,
    });
  }
}
