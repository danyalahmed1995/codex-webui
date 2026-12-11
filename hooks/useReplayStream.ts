"use client";

import { useCallback } from "react";
import { useActiveSession } from "@/stores/active-session";
import { consumeSseStream } from "./sse-client";
import { abortActiveStream, claimActiveStream, canDispatchStream, isActiveStream, isLiveStreamActive, releaseActiveStream } from "./stream-controller";
import type { SseEvent } from "@/types/api";

export function useReplayStream() {
  const { state, dispatch } = useActiveSession();
  const replay = useCallback(async (sessionId: string) => {
    if (isLiveStreamActive()) return;
    const controller = new AbortController();
    claimActiveStream(controller, "replay");
    let finished = false;
    let failed = false;
    let batch: SseEvent[] = [];
    const flush = () => {
      if (canDispatchStream(controller) && batch.length) dispatch({ type: "EVENT_BATCH", events: batch });
      batch = [];
    };
    dispatch({ type: "RESET" });
    dispatch({ type: "SET_RESUME", sessionId });
    dispatch({ type: "START_REPLAY" });
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/events`, { signal: controller.signal });
      if (!canDispatchStream(controller)) return;
      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: "replay failed" }));
        throw new Error(err.error || `HTTP ${response.status}`);
      }
      await consumeSseStream(response, event => {
        if (!canDispatchStream(controller)) return;
        if (event.type === "error" && event.severity !== "warning") failed = true;
        batch.push(event);
        if (batch.length >= 64 || event.type === "session.meta") flush();
      }, controller.signal);
      flush();
      finished = !failed && canDispatchStream(controller);
    } catch (err) {
      flush();
      if (canDispatchStream(controller)) dispatch({ type: "EVENT", event: { type: "error", message: err instanceof Error ? err.message : String(err) } });
    } finally {
      if (isActiveStream(controller)) {
        dispatch({ type: finished ? "FINISH_REPLAY" : "ABORT" });
        if (controller.signal.aborted) dispatch({ type: "EVENT", event: { type: "error", severity: "warning", message: "History loading stopped. Select the conversation again to load all saved messages." } });
        releaseActiveStream(controller);
      }
    }
  }, [dispatch]);
  return { replay, abort: abortActiveStream, isReplaying: state.isReplayLoading };
}
