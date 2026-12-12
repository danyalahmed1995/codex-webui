/**
 * Pure active-session state transitions.
 *
 * Keeping the reducer outside the React provider gives live execution and
 * replay one testable state-machine seam. The provider remains responsible
 * only for wiring React Context and dispatch.
 */

import type { ActiveSessionState, Action } from "@/stores/active-session";
import type { SseEvent, Usage } from "@/types/api";

const EMPTY_USAGE: Usage = {
  input_tokens: 0,
  cached_input_tokens: 0,
  cache_write_input_tokens: 0,
  output_tokens: 0,
  reasoning_output_tokens: 0,
};

export const initialState: ActiveSessionState = {
  status: "idle",
  liveControl: null,
  liveServiceTier: null,
  streamingItemId: null,
  threadId: null,
  sessionMeta: null,
  timeline: [],
  totalUsage: EMPTY_USAGE,
  rateLimits: null,
  contextTokens: null,
  contextWindow: null,
  hasUsageSnapshot: false,
  error: null,
  isReplay: false,
  isReplayLoading: false,
  resumeSessionId: null,
};

export function reducer(state: ActiveSessionState, action: Action): ActiveSessionState {
  switch (action.type) {
    case "EVENT":
      return handleEvent(state, action.event);

    case "EVENT_BATCH":
      return handleEventBatch(state, action.events);

    case "REFRESH_SESSION_USAGE":
      if ((state.threadId ?? state.resumeSessionId) !== action.sessionId || state.isReplayLoading || state.status === "running") return state;
      // A manual refresh reads historical rollout data, never account-wide live limits.
      return handleEvent(state, { type: "usage.updated", snapshot: { ...action.snapshot, rateLimits: undefined } });

    case "ABORT":
      return finishInterrupted(state, state.status === "failed" ? "failed" : "aborted");


    case "RESET":
      return { ...initialState, rateLimits: state.rateLimits };

    case "START_REPLAY":
      return {
        ...initialState,
        status: "running",
        isReplay: true,
        isReplayLoading: true,
        // 速率限制是账号级实时状态，不应随历史会话切换而回退。
        rateLimits: state.rateLimits,
        resumeSessionId: state.resumeSessionId,
      };

    case "FINISH_REPLAY":
      return {
        ...state,
        isReplayLoading: false,
        streamingItemId: null,
        status: state.status === "running" ? "completed" : state.status,
        // 历史 rollout 偶尔缺少 turn.completed；回放已结束就不能继续显示为实时运行中。
        timeline: state.timeline.map((entry) =>
          entry.kind === "turn" && entry.status === "running"
            ? { ...entry, status: "completed" }
            : entry,
        ),
      };

    case "START_EXECUTION": {
      if (action.resumeSessionId) {
        return {
          ...state,
          status: "running",
          liveControl: null,
          liveServiceTier: null,
          streamingItemId: null,
          error: null,
          isReplay: false,
          isReplayLoading: false,
          resumeSessionId: action.resumeSessionId,
          timeline: expireInputs(state.timeline),
        };
      }

      return {
        ...initialState,
        status: "running",
        isReplay: false,
        rateLimits: state.rateLimits,
      };
    }

    case "FOLLOWUP_ACCEPTED":
      if (state.liveControl?.id !== action.controlId) return state;
      if (state.timeline.some(e => e.kind === "item" && e.item.type === "user_message" && e.item.clientId === action.messageId)) return state;
      return { ...state, timeline: [...state.timeline, {
        kind: "item", id: action.messageId,
        item: { id: action.messageId, type: "user_message", clientId: action.messageId, text: action.text, images: action.images, attachments: action.attachments },
        timestamp: action.timestamp,
      }] };

    case "ADD_PENDING_USER_MESSAGE":
      return {
        ...state,
        timeline: [
          ...state.timeline,
          {
            kind: "item",
            id: action.item.id,
            item: action.item,
            timestamp: action.timestamp,
            pendingUserMessage: true,
          },
        ],
      };

    case "SET_GLOBAL_RATE_LIMITS":
      return { ...state, rateLimits: action.rateLimits };

    case "SET_RESUME":
      return { ...state, resumeSessionId: action.sessionId };

    default:
      return state;
  }
}

function handleEvent(state: ActiveSessionState, event: SseEvent): ActiveSessionState {
  switch (event.type) {
    case "session.meta":
      return {
        ...state,
        sessionMeta: event.meta,
        threadId: event.meta.session_id,
      };

    case "thread.started":
      return {
        ...state,
        threadId: event.thread_id,
        liveServiceTier: event.serviceTier ?? null,
        status: "running",
      };

    case "turn.control":
      if (state.isReplay || state.status !== "running" || state.threadId !== event.control.threadId) return state;
      return { ...state, liveControl: event.control };

    case "turn.started":
      return {
        ...state,
        streamingItemId: null,
        status: "running",
        timeline: [
          ...state.timeline,
          {
            kind: "turn",
            id: `turn_${state.timeline.length}`,
            status: "running",
            startedAt: event.startedAt,
          },
        ],
      };

    case "input.resolved":
      return { ...state, timeline: state.timeline.map(entry => entry.kind === "item" && entry.item.type === "user_input_request" && entry.item.interactionId === event.interactionId && entry.item.resolution !== "answered"
        ? { ...entry, item: { ...entry.item, resolution: event.resolution, receipt: event.resolution === "answered" ? event.receipt : undefined } } : entry) };

    case "agent.delta": {
      if (state.isReplay || state.status !== "running" || !event.delta) return state;
      const index = state.timeline.findIndex(entry => entry.kind === "item" && entry.item.id === event.itemId && entry.item.type === "agent_message");
      const entry = state.timeline[index];
      if (entry?.kind === "item" && entry.item.type === "agent_message") {
        const timeline = [...state.timeline];
        timeline[index] = { ...entry, item: { ...entry.item, text: entry.item.text + event.delta } };
        return { ...state, timeline, streamingItemId: event.itemId };
      }
      return { ...handleEvent(state, { type: "item.updated", item: { id: event.itemId, type: "agent_message", text: event.delta } }), streamingItemId: event.itemId };
    }
    case "item.updated":
    case "item.completed": {
      if (event.type === "item.completed" && state.streamingItemId === event.item.id) {
        state = { ...state, streamingItemId: null };
      }
      const completedEntry = {
        kind: "item" as const,
        id: event.item.id,
        item: event.item,
        timestamp: event.timestamp,
      };
      if (event.item.type === "user_message") {
        const timeline = [...state.timeline];
        for (let i = timeline.length - 1; i >= 0; i--) {
          const entry = timeline[i];
          if (
            entry.kind === "item" &&
            entry.pendingUserMessage &&
            entry.item.type === "user_message" &&
            entry.item.text === event.item.text
          ) {
            timeline[i] = completedEntry;
            return { ...state, timeline };
          }
        }
      }
      // Live start/delta/completion share an item ID. Replace, don't duplicate.
      if (!state.isReplay) {
        const index = state.timeline.findIndex(entry => entry.kind === "item" && entry.item.id === event.item.id);
        if (index >= 0) {
          const timeline = [...state.timeline];
          timeline[index] = completedEntry;
          return { ...state, timeline };
        }
      }
      return {
        ...state,
        timeline: [
          ...state.timeline,
          completedEntry,
        ],
      };
    }

    case "turn.completed": {
      const timeline = expireInputs(state.timeline).map(entry => entry.kind === "item" && entry.pendingUserMessage ? { ...entry, pendingUserMessage: undefined } : entry);
      for (let i = timeline.length - 1; i >= 0; i--) {
        const entry = timeline[i];
        if (entry.kind === "turn") {
          timeline[i] = {
            ...entry,
            status: "completed",
            usage: event.usage,
            startedAt: event.startedAt ?? entry.startedAt,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
          };
          break;
        }
      }
      return {
        ...state,
        timeline,
        totalUsage: state.hasUsageSnapshot
          ? state.totalUsage
          : addUsage(state.totalUsage, event.usage),
        contextTokens: state.hasUsageSnapshot
          ? state.contextTokens
          : event.usage.input_tokens,
        status: "completed",
        streamingItemId: null,
      };
    }

    case "turn.aborted":
      return finishInterrupted(state, "aborted");

    case "turn.failed": {
      const timeline = expireInputs(state.timeline).map(entry => entry.kind === "item" && entry.pendingUserMessage ? { ...entry, pendingUserMessage: undefined } : entry);
      for (let i = timeline.length - 1; i >= 0; i--) {
        const entry = timeline[i];
        if (entry.kind === "turn" && entry.status === "running") {
          timeline[i] = {
            ...entry,
            status: "failed",
            completedAt: Math.floor(Date.now() / 1000),
          };
          break;
        }
      }
      const msg = event.error || event.message || "turn failed";
      return {
        ...state,
        timeline,
        error: msg,
        status: "failed",
        streamingItemId: null,
      };
    }

    case "rate_limits.updated":
      if (state.isReplay) return state;
      return {
        ...state,
        rateLimits: { ...state.rateLimits, ...event.rateLimits },
      };

    case "usage.updated":
      return {
        ...state,
        totalUsage: event.snapshot.totalUsage ?? state.totalUsage,
        contextTokens:
          event.snapshot.contextTokens ??
          event.snapshot.lastUsage?.input_tokens ??
          state.contextTokens,
        contextWindow: event.snapshot.contextWindow ?? state.contextWindow,
        // 回放的 token_count 是历史快照；只允许实时流更新账号级限额。
        rateLimits: state.isReplay
          ? state.rateLimits
          : event.snapshot.rateLimits ?? state.rateLimits,
        hasUsageSnapshot: true,
      };

    case "error":
      return { ...(event.severity === "warning" ? state : finishInterrupted(state, "failed")), error: event.message };


    default:
      return state;
  }
}

function addUsage(a: Usage, b: Usage): Usage {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    cached_input_tokens: a.cached_input_tokens + b.cached_input_tokens,
    cache_write_input_tokens: a.cache_write_input_tokens + b.cache_write_input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    reasoning_output_tokens: a.reasoning_output_tokens + b.reasoning_output_tokens,
  };
}

function finishInterrupted(state: ActiveSessionState, status: "failed" | "aborted"): ActiveSessionState {
  const active = state.status === "running" || state.isReplayLoading;
  const timeline = expireInputs(state.timeline).map(entry => entry.kind === "turn" && entry.status === "running"
    ? { ...entry, status }
    : entry.kind === "item" && entry.pendingUserMessage ? { ...entry, pendingUserMessage: undefined }
    : entry.kind === "item" && entry.item.type === "command_execution" && entry.item.status === "in_progress" ? { ...entry, item: { ...entry.item, status: "completed" as const } } : entry);
  return { ...state, timeline, streamingItemId: null, isReplayLoading: false, status: status === "failed" || active ? status : state.status };
}

function handleEventBatch(state: ActiveSessionState, events: SseEvent[]): ActiveSessionState {
  let next = state;
  let appended: ActiveSessionState["timeline"] = [];
  const flush = () => {
    if (appended.length) next = { ...next, timeline: [...next.timeline, ...appended] };
    appended = [];
  };
  for (const event of events) {
    if (event.type === "item.completed" && event.item.type !== "user_message") {
      appended.push({ kind: "item", id: event.item.id, item: event.item, timestamp: event.timestamp });
    } else { flush(); next = handleEvent(next, event); }
  }
  flush();
  return next;
}

function expireInputs(timeline: ActiveSessionState["timeline"]): ActiveSessionState["timeline"] {
  return timeline.map(entry => entry.kind === "item" && entry.item.type === "user_input_request" && !entry.item.resolution
    ? { ...entry, item: { ...entry.item, resolution: "expired" as const } } : entry);
}
