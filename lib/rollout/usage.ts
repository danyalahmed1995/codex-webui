import type { UsageSnapshot } from "@/types/api";
import { extractUsageSnapshotFromTokenCount } from "@/lib/codex/usage-snapshot";
import { open, stat } from "node:fs/promises";
import { isCompressed } from "./paths";
import { readRolloutLines } from "./reader";

const cache = new Map<string, { signature: string; snapshot: UsageSnapshot | null }>();

/** The last token-count record is usually near EOF. Read a bounded tail of plain
 * rollouts first; fall back to streaming for old/large/compressed records. */
export async function readLatestUsageSnapshot(filePath: string, signal?: AbortSignal): Promise<UsageSnapshot | null> {
  if (signal?.aborted) return null;
  const info = await stat(filePath);
  const signature = `${info.size}:${info.mtimeMs}:${info.ino}`;
  const cached = cache.get(filePath);
  if (cached?.signature === signature) return cached.snapshot;

  let latest: UsageSnapshot | null = null;
  if (!isCompressed(filePath)) {
    const file = await open(filePath, "r");
    try {
      // Bound the allocation even if a log contains enormous embedded images.
      const length = Math.min(info.size, 2 * 1024 * 1024);
      if (length > 0) {
        const start = info.size - length;
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await file.read(buffer, 0, length, start);
        const lines = buffer.subarray(0, bytesRead).toString("utf8").split("\n");
        if (start > 0) lines.shift();
        for (let i = lines.length - 1; i >= 0 && !signal?.aborted; i--) {
          if (!lines[i].includes('"token_count"')) continue;
          try {
            const line = JSON.parse(lines[i]);
            if (line.type === "event_msg" && line.payload?.type === "token_count") {
              latest = extractUsageSnapshotFromTokenCount(line.payload, line.timestamp);
              if (latest) break;
            }
          } catch { /* a concurrent writer may have left a partial final line */ }
        }
      }
    } finally { await file.close(); }
  }
  if (!latest) {
    for await (const line of readRolloutLines(filePath, signal)) {
      if (signal?.aborted) return null;
      if (line.type !== "event_msg" || !line.payload || typeof line.payload !== "object") continue;
      const payload = line.payload as Record<string, unknown>;
      if (payload.type === "token_count") latest = extractUsageSnapshotFromTokenCount(payload, line.timestamp) ?? latest;
    }
  }
  if (!signal?.aborted) {
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(filePath, { signature, snapshot: latest });
  }
  return latest;
}
