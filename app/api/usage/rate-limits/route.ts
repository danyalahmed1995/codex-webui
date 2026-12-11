import { listSessions } from "@/lib/rollout/list";
import { readLatestUsageSnapshot } from "@/lib/rollout/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 从最近更新的 rollout 中恢复账号级限额。
 *
 * 额度本身并不属于某一个会话；这里只在浏览器还没有缓存时提供初始显示值。
 */
export async function GET(request: Request): Promise<Response> {
  const sessions = await listSessions({ limit: 20 });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  request.signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 4000);
  if (request.signal.aborted) cancel();
  const signal = controller.signal;
  try {

  for (const session of sessions) {
    if (signal.aborted) break;
    const snapshot = await readLatestUsageSnapshot(session.path, signal).catch(() => null);
    if (!snapshot?.rateLimits) continue;

    return Response.json(
      { rateLimits: snapshot.rateLimits, observedAt: session.updatedAt },
      { headers: { "cache-control": "no-store" } },
    );
  }

  return Response.json(
    { rateLimits: null },
    { status: 404, headers: { "cache-control": "no-store" } },
  );
  } finally { clearTimeout(timer); request.signal.removeEventListener("abort", cancel); }
}
