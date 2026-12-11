import type { TimelineEntry } from "@/stores/active-session";
import type { FileChangeItem } from "@/types/api";

function object(value: unknown): Record<string, unknown> | null {
  try {
    if (typeof value === "string") value = JSON.parse(value);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export function summarizeInspector(timeline: TimelineEntry[]) {
  const diffs = new Map<string, FileChangeItem>();
  const sources = new Map<string, number>();
  const spawnCalls = new Set<string>();
  const agentTasks = new Set<string>();
  let recordedDurationMs = 0;
  let durationCount = 0;
  let latestDurationMs: number | undefined;
  let runningStartedAt: number | undefined;

  function source(name: string) {
    if (name) sources.set(name, (sources.get(name) ?? 0) + 1);
  }

  for (const entry of timeline) {
    if (entry.kind === "turn") {
      runningStartedAt = entry.status === "running" ? entry.startedAt : undefined;
      const duration = entry.durationMs ?? (entry.startedAt !== undefined && entry.completedAt !== undefined ? (entry.completedAt - entry.startedAt) * 1000 : undefined);
      if (duration !== undefined && Number.isFinite(duration) && duration >= 0) {
        recordedDurationMs += duration;
        durationCount++;
        latestDurationMs = duration;
      }
      continue;
    }
    const item = entry.item;
    if (item.type === "file_change" && item.patch) {
      diffs.delete(item.path);
      diffs.set(item.path, item);
    }
    if (item.type === "mcp_tool_call") source(item.server || "MCP");
    if (item.type === "web_search") source("Web search");

    // Older desktop rollouts can carry raw function_call records through replay.
    // Count only structured, successful spawn results; never infer completion from prose.
    const raw = item as unknown as Record<string, unknown>;
    if (raw.type === "function_call" && typeof raw.call_id === "string") {
      if (raw.name === "spawn_agent") spawnCalls.add(raw.call_id);
      if (typeof raw.name === "string" && raw.name.startsWith("mcp__")) {
        source(raw.name.split("__")[1] || "MCP");
      } else if (typeof raw.namespace === "string" && raw.namespace.startsWith("mcp__")) {
        source(raw.namespace.split("__")[1] || "MCP");
      }
    }
    if (raw.type === "function_call_output" && typeof raw.call_id === "string" && spawnCalls.has(raw.call_id)) {
      const result = object(raw.output);
      if (result && typeof result.task_name === "string") agentTasks.add(result.task_name);
      else if (result && typeof result.agent_id === "string") agentTasks.add(result.agent_id);
    }
  }
  return {
    diffs: Array.from(diffs.values()).reverse(),
    sources: Array.from(sources.entries()).sort((a, b) => b[1] - a[1]),
    agentTasks: agentTasks.size, spawnRequests: spawnCalls.size,
    recordedDurationMs: durationCount ? recordedDurationMs : undefined,
    latestDurationMs, runningStartedAt,
  };
}
