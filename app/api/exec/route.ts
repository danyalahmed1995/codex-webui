/** POST /api/exec — bridge Codex app-server JSON-RPC to the existing SSE UI. */

import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { ExecRequest, Usage } from "@/types/api";
import { AttachmentError, resolveAttachments, buildAttachmentInput } from "@/lib/server/attachments";
import { createSseResponse } from "@/lib/server/sse";
import { registerLiveTurn, clearLiveTurn } from "@/lib/codex/live-turns";
import { getConfigResponse } from "@/lib/server/config";
import { priorityTier } from "@/lib/codex/service-tier";
import { validateExecRequest } from "@/lib/codex/args";
import { AppServerConnection } from "@/lib/codex/app-server";
import {
  mapAppServerItem,
  mapAsyncUserInput,
  mapAppServerRateLimits,
  mapTokenUsage,
  mapUserInputRequest,
  type AppServerUserInputParams,
} from "@/lib/codex/app-server-events";
import {
  clearConnectionInteractions,
  expireBlockingInteraction,
  registerInteraction,
} from "@/lib/codex/interactions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMPTY_USAGE: Usage = {
  input_tokens: 0,
  cached_input_tokens: 0,
  cache_write_input_tokens: 0,
  output_tokens: 0,
  reasoning_output_tokens: 0,
};

export async function POST(request: NextRequest): Promise<Response> {
  let body: Partial<ExecRequest>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid json body" }, { status: 400 });
  }

  const validationError = validateExecRequest(body);
  if (validationError) return Response.json({ error: validationError }, { status: 400 });
  const req = body as ExecRequest;
  let input;
  try { input = buildAttachmentInput(req.prompt, await resolveAttachments(req.attachmentIds)); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invalid attachment" }, { status: error instanceof AttachmentError ? error.status : 500 }); }
  const catalog = getConfigResponse();
  const model = catalog.models.find(m => m.value === (req.model ?? catalog.defaults.model));
  if (req.serviceTier === "priority" && !priorityTier(model)) {
    return Response.json({ error: "Fast mode is not advertised for this model. Select Standard or another model." }, { status: 400 });
  }
  // Explicit Standard resets a resumed Fast thread. Legacy clients can omit the tier.
  const tier = req.serviceTier;

  return createSseResponse(async (emit, signal) => {
    let connection: AppServerConnection | undefined;
    try {
      connection = new AppServerConnection(req.cwd, signal);
      await connection.initialize();
    } catch (error) {
      connection?.kill();
      await emit({ type: "error", message: formatError(error, "app-server startup failed") });
      return;
    }

    let latestUsage = EMPTY_USAGE;
    let terminal = false;
    const seenAsyncQuestions = new Set<string>();
    let controlId: string | undefined;
    try {
      const common = {
        cwd: req.cwd,
        model: req.model || null,
        ...(tier ? { serviceTier: tier } : {}),
        approvalPolicy: req.approvalPolicy === "on-failure" ? "on-request" : req.approvalPolicy,
        // Web UI 目前只呈现结构化问题；权限审批仍交给 Codex 的自动审查器，
        // 避免 app-server 在不可见的 approval request 上挂起。
        approvalsReviewer: "auto_review",
        sandbox: req.sandbox,
      };
      const result = req.resumeSessionId
        ? await connection.request("thread/resume", {
            threadId: req.resumeSessionId,
            ...common,
            excludeTurns: true,
          })
        : await connection.request("thread/start", {
            ...common,
            ephemeral: req.ephemeral ?? false,
          });
      const threadId = readThreadId(result) ?? req.resumeSessionId;
      if (!threadId) throw new Error("app-server returned no thread id");

      const effectiveTier = readString(result, "serviceTier");
      if (tier === "priority" && effectiveTier !== "priority") throw new Error("Codex did not confirm Fast mode for this thread");
      await emit({ type: "thread.started", thread_id: threadId, serviceTier: effectiveTier });
      const activeModel = readString(result, "model") ?? req.model ?? "";
      const turnResult = await connection.request("turn/start", {
        threadId,
        input,
        cwd: req.cwd,
        model: req.model || null,
        effort: req.effort || null,
        ...(tier ? { serviceTier: tier } : {}),
        approvalPolicy: common.approvalPolicy,
        approvalsReviewer: common.approvalsReviewer,
        collaborationMode: req.collaborationMode === "plan"
          ? {
              mode: "plan",
              settings: {
                model: activeModel,
                reasoning_effort: req.effort || null,
                developer_instructions: null,
              },
            }
          : undefined,
      });

      const activeTurn = (turnResult as { turn?: { id?: string } })?.turn?.id;
      if (activeTurn) {
        controlId = randomUUID();
        const control = { id: controlId, threadId, turnId: activeTurn };
        registerLiveTurn(control, connection, signal);
        await emit({ type: "turn.control", control });
      }
      for await (const message of connection.events()) {
        if (signal.aborted) break;
        const method = message.method;
        const params = (message.params ?? {}) as Record<string, unknown>;
        // Subagent and unrelated thread notifications cannot complete the parent turn.
        if (message.id === undefined && typeof params.threadId === "string" && params.threadId !== threadId) continue;
        const eventTurnId = typeof params.turnId === "string" ? params.turnId : (params.turn as { id?: string } | undefined)?.id;
        if (message.id === undefined && activeTurn && eventTurnId && eventTurnId !== activeTurn) continue;

        if (method === "turn/started") {
          await emit({ type: "turn.started", startedAt: readTurnTime(params, "startedAt") ?? Math.floor(Date.now() / 1000) });
        } else if (method === "item/started") {
          const item = params.item as Record<string, unknown> | undefined;
          if (item?.type === "commandExecution") {
            for (const mapped of mapAppServerItem(item)) await emit({ type: "item.updated", item: mapped, timestamp: new Date().toISOString() });
          }
        } else if (method === "item/agentMessage/delta" && typeof params.itemId === "string" && typeof params.delta === "string") {
          await emit({ type: "agent.delta", itemId: params.itemId, delta: params.delta });
        } else if (method === "item/completed") {
          const item = params.item as Record<string, unknown> | undefined;
          if (item) {
            const interactionId = randomUUID();
            const question = mapAsyncUserInput(interactionId, item);
            const turnId = eventTurnId ?? activeTurn;
            if (question && turnId) {
              if (seenAsyncQuestions.has(question.id)) continue;
              seenAsyncQuestions.add(question.id);
              registerInteraction(interactionId, { kind: "async", connection, threadId, turnId, questions: question.questions });
              await emit({ type: "item.completed", item: question, timestamp: new Date().toISOString() });
              continue;
            }
            for (const mapped of mapAppServerItem(item)) {
              await emit({ type: "item.completed", item: mapped, timestamp: new Date().toISOString() });
            }
          }
        } else if (method === "account/rateLimits/updated") {
          const rateLimits = mapAppServerRateLimits(params.rateLimits);
          if (rateLimits) await emit({ type: "rate_limits.updated", rateLimits });
        } else if (method === "thread/tokenUsage/updated") {
          const snapshot = mapTokenUsage((params.tokenUsage ?? {}) as Parameters<typeof mapTokenUsage>[0]);
          latestUsage = snapshot.lastUsage ?? latestUsage;
          await emit({ type: "usage.updated", snapshot });
        } else if (method === "item/tool/requestUserInput" && message.id !== undefined) {
          const interactionId = randomUUID();
          const input = params as unknown as AppServerUserInputParams;
          registerInteraction(interactionId, { kind: "blocking", connection, requestId: message.id, questions: input.questions });
          await emit(mapUserInputRequest(interactionId, input));
        } else if (method === "serverRequest/resolved" && (typeof params.requestId === "string" || typeof params.requestId === "number")) {
          const interactionId = expireBlockingInteraction(connection, params.requestId);
          if (interactionId) await emit({ type: "input.resolved", interactionId, resolution: "expired" });
        } else if (method === "turn/completed") {
          const turn = (params.turn ?? {}) as Record<string, unknown>;
          terminal = true;
          if (controlId) clearLiveTurn(controlId);
          if (turn.status === "interrupted" || turn.status === "aborted" || turn.status === "cancelled") {
            await emit({ type: "turn.aborted" });
          } else if (turn.status !== "completed") {
            const error = turn.error as { message?: string } | null;
            await emit({ type: "turn.failed", error: error?.message ?? "turn failed" });
          } else {
            await emit({
              type: "turn.completed",
              usage: latestUsage,
              startedAt: numberOrUndefined(turn.startedAt),
              completedAt: numberOrUndefined(turn.completedAt),
              durationMs: numberOrUndefined(turn.durationMs),
            });
          }
          break;
        } else if (method === "error") {
          const error = params.error as { message?: string } | undefined;
          await emit({ type: "error", message: error?.message ?? String(params.message ?? "Codex error"), severity: params.willRetry === true ? "warning" : "error" });
        } else if (message.id !== undefined && method) {
          // Never silently hang or implicitly approve an unsupported server request.
          connection.rejectRequest(message.id, method);
          await emit({ type: "error", message: `Unsupported Codex request: ${method}`, severity: "warning" });
        }
      }
      if (!terminal && !signal.aborted) throw connection.failure() ?? new Error("Codex stream ended before the turn completed");
    } catch (error) {
      await emit({
        type: "error",
        message: formatError(error, "app-server stream failed"),
        stderr: connection.stderr().trim().slice(-2000) || undefined,
      });
    } finally {
      if (controlId) clearLiveTurn(controlId);
      clearConnectionInteractions(connection);
      connection.kill();
    }
  }, request.signal);
}

function readThreadId(result: unknown): string | null {
  const thread = (result as { thread?: { id?: unknown } } | null)?.thread;
  return typeof thread?.id === "string" ? thread.id : null;
}

function readString(result: unknown, key: string): string | null {
  const value = (result as Record<string, unknown> | null)?.[key];
  return typeof value === "string" ? value : null;
}

function readTurnTime(params: Record<string, unknown>, key: string): number | undefined {
  const turn = params.turn as Record<string, unknown> | undefined;
  return numberOrUndefined(turn?.[key]);
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function formatError(error: unknown, prefix: string): string {
  return `${prefix}: ${error instanceof Error ? error.message : String(error)}`;
}
