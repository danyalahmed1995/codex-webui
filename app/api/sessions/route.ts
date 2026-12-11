/** GET /api/sessions — 列出历史会话 */

import { NextRequest } from "next/server";
import { listSessions } from "@/lib/rollout/list";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const sp = request.nextUrl.searchParams;
  const cwd = sp.get("cwd") || undefined;
  const q = sp.get("q") || undefined;
  const raw = Number(sp.get("limit") ?? 200);
  const limit = Number.isFinite(raw) ? Math.min(9999, Math.max(1, Math.floor(raw))) : 200;

  try {
    const items = await listSessions({ cwd, q, limit: limit + 1 });
    return Response.json({ items: items.slice(0, limit), hasMore: items.length > limit }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 500 });
  }
}
