type StreamKind = "exec" | "replay" | "usage";
let active: { controller: AbortController; kind: StreamKind } | null = null;

export function claimActiveStream(controller: AbortController, kind: StreamKind = "replay"): void {
  const previous = active;
  active = { controller, kind };
  if (previous && previous.controller !== controller) previous.controller.abort();
}
export function isActiveStream(controller: AbortController): boolean { return active?.controller === controller; }
export function canDispatchStream(controller: AbortController): boolean { return isActiveStream(controller) && !controller.signal.aborted; }
export function isLiveStreamActive(): boolean { return active?.kind === "exec" && !active.controller.signal.aborted; }
export function setStreamKind(controller: AbortController, kind: StreamKind): void { if (active?.controller === controller) active.kind = kind; }
export function releaseActiveStream(controller: AbortController): void { if (isActiveStream(controller)) active = null; }
export function abortActiveStream(): void { active?.controller.abort(); }

/** Navigation discards the old stream's ownership before aborting it. */
export function discardActiveStream(): void {
  const previous = active;
  active = null;
  previous?.controller.abort();
}

export function confirmSessionNavigation(): boolean {
  if (isLiveStreamActive() && !window.confirm("A Codex task is still running. Switching conversations will stop it. Continue?")) return false;
  discardActiveStream();
  return true;
}
