"use client";

import { createCompletionNotifier, notifyTaskCompletion } from "@/lib/ui/desktop-notifications";
import { useShowcaseMode } from "@/components/showcase/showcase-context";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useCallback } from "react";
import { createLiveTextChannel, liveAssistantText } from "@/lib/ui/live-assistant-text";
import { createDeltaBuffer, createTextFrameScheduler } from "@/lib/ui/stream-deltas";
import { useSWRConfig } from "swr";
import { displayAttachments } from "@/lib/ui/attachments";
import type { ExecRequest, AttachmentRef } from "@/types/api";
import { useActiveSession } from "@/stores/active-session";
import { consumeSseStream } from "./sse-client";
import { abortActiveStream, claimActiveStream, canDispatchStream, isActiveStream, isLiveStreamActive, releaseActiveStream, setStreamKind } from "./stream-controller";
import { fetchUsageSnapshot } from "./useUsageRefresh";

let pendingUserMessageCounter = 0;
export function useExecStream() {
  const { state, dispatch, dispatchEvent } = useActiveSession();
  const { mutate } = useSWRConfig();
  const showcase = useShowcaseMode();
  const { t } = useLanguage();

  const run = useCallback(async (req: ExecRequest, attachments: readonly AttachmentRef[] = []) => {
    // Protect double-clicks and multiple composer entry points before React rerenders.
    if (isLiveStreamActive() || state.isReplayLoading) return;
    const controller = new AbortController();
    claimActiveStream(controller, "exec");
    let streamedSessionId = req.resumeSessionId;
    let terminal = false;
    const onCompletion = createCompletionNotifier(() => {
      if (!showcase) notifyTaskCompletion(t("notifications.completedTitle"), t("notifications.completedBody"));
    });
    let receivedUsage = false;
    let startedThread = false;
    liveAssistantText.clear();
    const textChannel = createLiveTextChannel(
      delta => { if (isActiveStream(controller)) dispatchEvent({ type: "agent.delta", ...delta }); },
      (id, text) => { if (canDispatchStream(controller)) liveAssistantText.publish(id, text); },
    );
    const deltas = createDeltaBuffer(delta => {
      if (canDispatchStream(controller)) textChannel.append(delta);
    }, createTextFrameScheduler());
    dispatch({ type: "START_EXECUTION", resumeSessionId: req.resumeSessionId ?? null });
    dispatch({
      type: "ADD_PENDING_USER_MESSAGE",
      item: { id: `pending-user-${Date.now()}-${pendingUserMessageCounter++}`, type: "user_message", text: req.prompt, ...displayAttachments(attachments) },
      timestamp: new Date().toISOString(),
    });
    try {
      const response = await fetch("/api/exec", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(req), signal: controller.signal,
      });
      if (!canDispatchStream(controller)) return;
      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: "request failed" }));
        if (canDispatchStream(controller)) dispatchEvent({ type: "error", message: err.error || `HTTP ${response.status}` });
        return;
      }
      await consumeSseStream(response, event => {
        if (!canDispatchStream(controller)) return;
        if (event.type === "agent.delta") {
          deltas.push(event);
          return;
        }
        // Usage telemetry does not require interrupting the current text frame.
        if (event.type !== "usage.updated" && event.type !== "rate_limits.updated") deltas.flush();
        if (event.type === "item.completed") {
          textChannel.complete(event.item.id, event.item.type === "agent_message" ? event.item.text : undefined);
        }
        if (event.type === "turn.started") textChannel.finish();
        if (event.type === "thread.started") {
          startedThread = true;
          streamedSessionId = event.thread_id;
          if (!req.ephemeral) dispatch({ type: "SET_RESUME", sessionId: event.thread_id });
        }
        if (event.type === "usage.updated" && event.snapshot.totalUsage) receivedUsage = true;
        if (event.type === "turn.completed" || event.type === "turn.failed" || event.type === "turn.aborted" || (event.type === "error" && event.severity !== "warning")) {
          textChannel.finish();
          terminal = true;
        }
        dispatchEvent(event);
        onCompletion(event);
      }, controller.signal);
      deltas.flush();
      if (!canDispatchStream(controller)) return;
      textChannel.finish();
      if (!terminal) {
        dispatchEvent({ type: "error", message: "Codex disconnected before completing the turn. Reopen the conversation to recover saved progress." });
      }
      // Live app-server usage is authoritative. Only scan the rollout when it was absent.
      if (!receivedUsage && streamedSessionId && !req.ephemeral && terminal) {
        setStreamKind(controller, "usage");
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const snapshot = await fetchUsageSnapshot(streamedSessionId, controller.signal);
          if (canDispatchStream(controller)) dispatch({ type: "REFRESH_SESSION_USAGE", sessionId: streamedSessionId, snapshot });
        } catch { /* inspector allows a manual retry */ }
        finally { clearTimeout(timeout); }
      }
    } catch (error) {
      if (canDispatchStream(controller)) {
        deltas.flush();
        textChannel.finish();
        dispatchEvent({ type: "error", message: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      if (canDispatchStream(controller)) deltas.flush();
      else deltas.discard();
      if (isActiveStream(controller)) {
        textChannel.finish();
        if (controller.signal.aborted && !terminal) dispatch({ type: "ABORT" });
        releaseActiveStream(controller);
      } else textChannel.discard();
      if (startedThread && !req.ephemeral) {
        void mutate(key => typeof key === "string" && key.startsWith("/api/sessions?"));
      }
    }
  }, [dispatch, dispatchEvent, mutate, state.isReplayLoading, showcase, t]);

  return { run, abort: abortActiveStream, isRunning: !state.isReplay && state.status === "running" };
}
