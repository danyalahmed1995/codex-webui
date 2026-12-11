import type {
  ItemCompletedEvent,
  ResponseItem,
  RateLimits,
  Usage,
  UsageSnapshot,
  UserInputQuestion,
  UserInputRequestItem,
  UserInputResponseRequest,
} from "@/types/api";

export interface AppServerUserInputParams {
  threadId: string;
  turnId: string;
  itemId: string;
  questions: UserInputQuestion[];
  autoResolutionMs: number | null;
}

export function mapUserInputRequest(
  interactionId: string,
  params: AppServerUserInputParams,
): ItemCompletedEvent {
  return {
    type: "item.completed",
    item: {
      id: `user-input:${params.itemId}`,
      type: "user_input_request",
      interactionId,
      questions: params.questions,
      autoResolutionMs: params.autoResolutionMs,
      mode: "blocking",
    },
    timestamp: new Date().toISOString(),
  };
}

export function normalizeUserInputAnswers(
  answers: NonNullable<UserInputResponseRequest["answers"]>,
): { answers: Record<string, { answers: string[] }> } {
  return {
    answers: Object.fromEntries(
      Object.entries(answers).map(([id, value]) => [
        id,
        { answers: Array.isArray(value) ? value : [value] },
      ]),
    ),
  };
}

type UnknownItem = Record<string, unknown> & { id?: string; type?: string };

export function mapAppServerItem(item: UnknownItem): ResponseItem[] {
  const id = typeof item.id === "string" ? item.id : crypto.randomUUID();
  switch (item.type) {
    case "agentMessage":
      return [{ id, type: "agent_message", text: String(item.text ?? "") }];
    case "reasoning": {
      const summary = Array.isArray(item.summary) ? item.summary.map(String) : [];
      const content = Array.isArray(item.content) ? item.content.map(String) : [];
      return [{ id, type: "reasoning", text: [...summary, ...content].join("\n\n") }];
    }
    case "commandExecution":
      return [{
        id,
        type: "command_execution",
        command: String(item.command ?? ""),
        cwd: typeof item.cwd === "string" ? item.cwd : undefined,
        aggregated_output: typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : undefined,
        exit_code: typeof item.exitCode === "number" ? item.exitCode : null,
        status: item.status === "inProgress" || item.status === "in_progress" ? "in_progress" : "completed",
      }];
    case "fileChange":
      return (Array.isArray(item.changes) ? item.changes : []).map((raw, index) => {
        const change = raw as Record<string, unknown>;
        const detail = typeof change.kind === "object" && change.kind ? change.kind as Record<string, unknown> : undefined;
        const kind = String(detail?.type ?? change.kind ?? "update");
        return {
          id: `${id}:${index}`,
          type: "file_change" as const,
          change: kind === "add" ? "create" as const : kind === "delete" ? "delete" as const : typeof detail?.move_path === "string" ? "rename" as const : "edit" as const,
          path: typeof detail?.move_path === "string" ? detail.move_path : String(change.path ?? ""),
          oldPath: typeof detail?.move_path === "string" ? String(change.path ?? "") : undefined,
          patch: typeof change.diff === "string" ? change.diff : undefined,
        };
      });
    case "mcpToolCall":
      return [{
        id,
        type: "mcp_tool_call",
        server: String(item.server ?? ""),
        tool: String(item.tool ?? ""),
        arguments: JSON.stringify(item.arguments ?? {}),
        output: item.result == null ? undefined : JSON.stringify(item.result),
        error: item.error == null ? undefined : JSON.stringify(item.error),
      }];
    case "webSearch":
      return [{ id, type: "web_search", query: String(item.query ?? "") }];
    case "plan":
      return [{ id, type: "plan_update", status: String(item.text ?? "") }];
    default:
      return [];
  }
}

interface TokenBreakdown {
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
}

function mapUsage(value: TokenBreakdown | undefined): Usage {
  return {
    input_tokens: value?.inputTokens ?? 0,
    cached_input_tokens: value?.cachedInputTokens ?? 0,
    cache_write_input_tokens: value?.cacheWriteInputTokens ?? 0,
    output_tokens: value?.outputTokens ?? 0,
    reasoning_output_tokens: value?.reasoningOutputTokens ?? 0,
  };
}

export function mapTokenUsage(tokenUsage: {
  total?: TokenBreakdown;
  last?: TokenBreakdown;
  modelContextWindow?: number | null;
}): UsageSnapshot {
  return {
    totalUsage: mapUsage(tokenUsage.total),
    lastUsage: mapUsage(tokenUsage.last),
    contextTokens: tokenUsage.last?.inputTokens ?? 0,
    contextWindow: tokenUsage.modelContextWindow ?? undefined,
    updatedAt: new Date().toISOString(),
  };
}

/** app-server uses camelCase rather than rollout snake_case; sparse updates do not erase previous values. */
export function mapAppServerRateLimits(value: unknown): RateLimits | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.limitId === "string" && raw.limitId !== "codex") return null;
  const result: RateLimits = {};
  const window = (v: unknown) => {
    if (!v || typeof v !== "object") return undefined;
    const w = v as Record<string, unknown>;
    if (typeof w.usedPercent !== "number" || !Number.isFinite(w.usedPercent)) return undefined;
    return { usedPercent: w.usedPercent, windowMinutes: typeof w.windowDurationMins === "number" ? w.windowDurationMins : undefined, resetsAt: typeof w.resetsAt === "number" ? w.resetsAt : undefined };
  };
  const primary = window(raw.primary);
  const secondary = window(raw.secondary);
  if (primary) result.primary = primary;
  if (secondary) result.secondary = secondary;
  if (typeof raw.limitId === "string") result.limitId = raw.limitId;
  if (typeof raw.planType === "string") result.planType = raw.planType;
  if (raw.credits && typeof raw.credits === "object") {
    const c = raw.credits as Record<string, unknown>;
    if (typeof c.hasCredits === "boolean") result.credits = { hasCredits: c.hasCredits, unlimited: c.unlimited === true, balance: typeof c.balance === "string" ? c.balance : undefined };
  }
  if (typeof raw.rateLimitReachedType === "string") result.rateLimitReachedType = raw.rateLimitReachedType;
  return Object.keys(result).length ? result : null;
}

/** Newer app-server clients receive async questions as an assistant message,
 * not as a blocking JSON-RPC server request. Preserve its item ID so the
 * question card replaces the streamed plain text rather than duplicating it. */
export function mapAsyncUserInput(interactionId: string, item: Record<string, unknown>): UserInputRequestItem | null {
  if (item.type !== "agentMessage" || item.delivery !== "async" || typeof item.id !== "string" || !Array.isArray(item.questions) || item.questions.length === 0) return null;
  const questions: UserInputQuestion[] = [];
  for (const raw of item.questions) {
    if (!raw || typeof raw !== "object" || typeof raw.title !== "string" || !raw.title.trim()) return null;
    const options = Array.isArray(raw.options)
      ? [...new Set<string>((raw.options as unknown[]).filter((value): value is string => typeof value === "string" && Boolean(value.trim())))].map(label => ({ label, description: "" }))
      : [];
    questions.push({ id: `question-${questions.length + 1}`, header: "", question: raw.title, isOther: true, isSecret: false, options: options.length ? options : null });
  }
  return { id: item.id, type: "user_input_request", interactionId, questions, mode: "async", autoResolutionMs: null };
}
