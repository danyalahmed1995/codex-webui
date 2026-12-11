import type { ThreadItem } from "@/types/api";

export type TrashEntry =
  | { kind: "chat"; id: string; title: string; cwd: string }
  | { kind: "project"; id: string; title: string; cwd: string };

export const TRASH_KEY = "codex-webui-trash-v1";
export const SHOWCASE_TRASH_KEY = "codex-webui-showcase-trash-v1";

export function projectKey(cwd: string): string {
  const trimmed = cwd.replace(/[\\/]+$/, "") || cwd;
  return /^[a-z]:[\\/]/i.test(cwd) ? trimmed.replace(/\\/g, "/").toLowerCase() : trimmed;
}

export function parseTrash(raw: string | null): TrashEntry[] {
  try {
    const data: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(data)) return [];
    const entries: TrashEntry[] = [];
    const seen = new Set<string>();
    for (const item of data) {
      if (!item || (item.kind !== "chat" && item.kind !== "project") ||
        typeof item.id !== "string" || !item.id ||
        typeof item.cwd !== "string" || typeof item.title !== "string") continue;
      const id = item.kind === "project" ? projectKey(item.cwd) : item.id;
      const key = item.kind + ":" + id;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ kind: item.kind, id, cwd: item.cwd, title: item.title.slice(0, 240) });
    }
    return entries;
  } catch { return []; }
}

export function visibleSessions(sessions: ThreadItem[], trash: TrashEntry[]): ThreadItem[] {
  const chats = new Set(trash.filter(e => e.kind === "chat").map(e => e.id));
  const projects = new Set(trash.filter(e => e.kind === "project").map(e => projectKey(e.cwd)));
  return sessions.filter(session => !chats.has(session.id) && !projects.has(projectKey(session.cwd)));
}

export function updateTrash(entries: TrashEntry[], entry: TrashEntry, remove = false): TrashEntry[] {
  const rest = entries.filter(e => e.kind !== entry.kind || e.id !== entry.id);
  return remove ? rest : [...rest, entry];
}
