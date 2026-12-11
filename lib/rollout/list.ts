/**
 * 会话列表扫描。
 *
 * 递归扫描 ~/.codex/sessions/ 与 archived_sessions/，对每个 rollout 文件：
 * - 读取首行 session_meta 提取元数据
 * - 读取前 N 行找首条用户消息作 preview
 * - 结合文件名时间戳与 mtime 组装 ThreadItem
 *
 * 支持 cwd 过滤、关键词搜索；上限 10000 文件。
 */

import { statSync } from "node:fs";
import path from "node:path";
import type { ThreadItem, SessionMeta } from "@/types/api";
import {
  sessionsRoot,
  archivedSessionsRoot,
  walkRolloutFiles,
  isCompressed,
  parseSessionIdFromFilename,
  parseTimestampFromFilename,
  fileMtime,
} from "./paths";
import { readFirstLine, readLinesUntil } from "./reader";
import type { RolloutLine } from "./types";
import { loadSessionIndex } from "./session-index";

export interface ListOptions {
  /** 按 cwd 过滤（仅返回该目录下的会话） */
  cwd?: string;
  /** 关键词搜索（匹配 preview） */
  q?: string;
  /** 返回上限 */
  limit?: number;
}

type CachedItem = { signature: string; title: string | undefined; item: ThreadItem | null };
const metadataCache = new Map<string, CachedItem>();
let scanInFlight: Promise<ThreadItem[]> | null = null;

async function scanSessions(): Promise<ThreadItem[]> {
  const files: string[] = [];
  for (const root of [sessionsRoot(), archivedSessionsRoot()]) {
    files.push(...walkRolloutFiles(root, 10000 - files.length));
    if (files.length >= 10000) break;
  }
  const indexMap = await loadSessionIndex();
  const byId = new Map<string, ThreadItem>();
  const present = new Set(files);
  for (const file of metadataCache.keys()) if (!present.has(file)) metadataCache.delete(file);
  for (const file of files) {
    try {
      const st = statSync(file);
      const signature = `${st.size}:${st.mtimeMs}:${st.ino}`;
      const id = parseSessionIdFromFilename(path.basename(file));
      if (!id) continue;
      const title = indexMap.get(id);
      const cached = metadataCache.get(file);
      const item = cached?.signature === signature && cached.title === title
        ? cached.item : await buildThreadItem(file, indexMap);
      metadataCache.set(file, { signature, title, item });
      if (!item) continue;
      const previous = byId.get(item.id);
      // Prefer an uncompressed copy when archives are being migrated.
      if (!previous || (previous.compressed && !item.compressed) ||
          (previous.compressed === item.compressed && item.updatedAt > previous.updatedAt)) byId.set(item.id, item);
    } catch { /* One missing or damaged rollout cannot hide all other sessions. */ }
  }
  return Array.from(byId.values()).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listSessions(opts: ListOptions = {}): Promise<ThreadItem[]> {
  // Share simultaneous list/search/bootstrap requests; cache per-file metadata between scans.
  if (!scanInFlight) scanInFlight = scanSessions().finally(() => { scanInFlight = null; });
  let filtered = await scanInFlight;
  if (opts.cwd) {
    const normalize = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
    const target = normalize(opts.cwd);
    filtered = filtered.filter(item => item.cwd && normalize(item.cwd) === target);
  }
  if (opts.q) {
    const q = opts.q.toLowerCase();
    filtered = filtered.filter(it => it.preview.toLowerCase().includes(q) || it.cwd.toLowerCase().includes(q));
  }
  const limit = Number.isFinite(opts.limit) ? Math.max(1, Math.min(10000, Math.floor(opts.limit!))) : 200;
  return filtered.slice(0, limit);
}

/** 从单个 rollout 文件构建 ThreadItem */
async function buildThreadItem(
  filePath: string,
  indexMap?: Map<string, string>,
): Promise<ThreadItem | null> {
  const name = path.basename(filePath);
  const sessionId = parseSessionIdFromFilename(name);
  if (!sessionId) return null;

  // 读取首行 meta
  const firstLine = await readFirstLine(filePath);
  if (!firstLine || firstLine.type !== "session_meta") return null;

  const meta = firstLine.payload as SessionMeta;
  if (!meta || typeof meta !== "object" || typeof meta.cwd !== "string") return null;

  // 过滤子代理会话（guardian / thread_spawn 等），这些不是用户发起的正常对话
  if (isSubagentSource(meta.source)) return null;

  // 标题优先级：session_index.jsonl 的 thread_name > 首条用户消息 preview
  const threadName = indexMap?.get(sessionId);
  const preview = typeof threadName === "string" && threadName.trim() ? truncate(threadName) : (await extractPreview(filePath)) ?? "(empty session)";

  const filenameTs = parseTimestampFromFilename(name);
  const createdAt = typeof meta.timestamp === "string" && meta.timestamp ? meta.timestamp : filenameTs || fileMtime(filePath);
  const updatedAt = fileMtime(filePath);

  return {
    id: sessionId,
    preview,
    cwd: meta.cwd || "",
    createdAt,
    updatedAt,
    source: typeof meta.source === "string" ? meta.source : undefined,
    cliVersion: meta.cli_version,
    modelProvider: meta.model_provider,
    gitBranch: meta.git_branch,
    path: filePath,
    compressed: isCompressed(name),
  };
}

/**
 * 判断 source 是否为子代理会话。
 *
 * 正常会话 source 为字符串："exec" / "cli" / "vscode" 等。
 * 子代理会话 source 为对象：{"subagent":{"other":"guardian"}} 或 {"subagent":{"thread_spawn":{...}}}。
 */
function isSubagentSource(source: unknown): boolean {
  if (!source) return false;
  if (typeof source === "string") return false;
  if (typeof source === "object" && source !== null) {
    return "subagent" in source;
  }
  return false;
}

/** 系统注入消息前缀：这些内容不是用户真实输入，跳过 */
const SYSTEM_INJECTION_PREFIXES = [
  "<recommended_plugins>",
  "# AGENTS.md",
  "# agents.md",
  "<INSTRUCTIONS>",
  "<!-- fastctx",
  "<environment_context>",
  "<user_environment>",
  "The following is the Codex agent history",
  "You are an automated reviewer",
  "<agent_history>",
];

/** 判断文本是否为系统注入（AGENTS.md / recommended_plugins / environment 等） */
function isSystemInjection(text: string): boolean {
  const t = text.trimStart();
  if (!t) return true;
  return SYSTEM_INJECTION_PREFIXES.some((p) => t.startsWith(p));
}

/**
 * 从系统注入文本中提取可读标题。
 *
 * - "# AGENTS.md instructions for <path>" → 项目名
 * - "The following is the Codex agent history..." → "代码审查"
 * - "<recommended_plugins>..." → null（跳过）
 * - 其他 → null
 */
function extractTitleFromInjection(text: string): string | null {
  const t = text.trimStart();

  // AGENTS.md 注入：提取项目路径最后一段作为标题
  const agentsMatch = t.match(/^#\s+AGENTS\.md\s+instructions\s+for\s+(.+)/i);
  if (agentsMatch) {
    const rawPath = agentsMatch[1].split(/\s+<|$/)[0].trim();
    const parts = rawPath.split(/[\\/]/);
    const projectName = parts[parts.length - 1] || parts[parts.length - 2];
    return projectName ? `${projectName}` : null;
  }

  // 审查/reviewer 会话
  if (t.startsWith("The following is the Codex agent history")) {
    return "代码审查";
  }
  if (t.startsWith("You are an automated reviewer")) {
    return "自动审查";
  }

  return null;
}

/** 提取首条真实用户消息作为预览文本（跳过 AGENTS.md / recommended_plugins 等系统注入） */
async function extractPreview(filePath: string): Promise<string | null> {
  let preview: string | null = null;
  let fallback: string | null = null;
  await readLinesUntil(filePath, (line) => {
    if (!line.payload || typeof line.payload !== "object") return false;
    let text: string | undefined;
    if (line.type === "event_msg") {
      const p = line.payload as { type?: string; message?: string; text?: string };
      if (p.type === "user_message") text = p.message || p.text;
    } else if (line.type === "response_item") {
      const p = line.payload as { type?: string; role?: string; content?: Array<{ type?: string; text?: string }> };
      if (p.type === "message" && p.role === "user" && Array.isArray(p.content)) {
        text = p.content.filter(c => c && (c.type === "input_text" || c.type === "text")).map(c => c.text || "").join("\n");
      }
    }
    if (typeof text !== "string" || !text.trim()) return false;
    if (isSystemInjection(text)) { fallback ??= extractTitleFromInjection(text); return false; }
    preview = truncate(text);
    return true;
  }, 150);
  return preview ?? fallback;
}

function truncate(s: string, max = 120): string {
  const t = s.trim().replace(/\s+/g, " ");
  return t.length > max ? t.slice(0, max) + "…" : t;
}

/** 获取会话元数据（不含 preview） */
export async function getSessionMeta(sessionId: string): Promise<{
  meta: SessionMeta;
  path: string;
} | null> {
  const { findRolloutFile } = await import("./paths");
  const filePath = findRolloutFile(sessionId);
  if (!filePath) return null;

  const firstLine = await readFirstLine(filePath);
  if (!firstLine || firstLine.type !== "session_meta") return null;

  return { meta: firstLine.payload as SessionMeta, path: filePath };
}

export type { RolloutLine };
