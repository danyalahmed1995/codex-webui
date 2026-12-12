"use client";

import { useMemo } from "react";
import { pendingUserInputs } from "@/lib/ui/user-input";
import { useActiveSession } from "@/stores/active-session";
import { useSessionList } from "@/hooks/useSessionList";
import { useConfig } from "@/hooks/useConfig";
import { abortActiveStream } from "@/hooks/stream-controller";
import { Square, Circle, Loader2, PanelRightOpen, PanelRightClose, Zap } from "lucide-react";
import { shortPath } from "@/lib/utils/format";

export function TopBar({ inspectorOpen, onToggleInspector }: { inspectorOpen: boolean; onToggleInspector: () => void }) {
  const { state } = useActiveSession();
  const { prefs } = useConfig();
  const { sessions } = useSessionList();
  const activeId = state.resumeSessionId || state.threadId;
  const rawTitle = sessions.find(session => session.id === activeId)?.preview || (activeId ? "Conversation" : "New session");
  const title = rawTitle.replace(/^#+\s*/, "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  const running = state.status === "running" || state.isReplayLoading;
  const needsInput = useMemo(() => pendingUserInputs(state).length > 0, [state]);
  const statusColor = needsInput ? "text-[hsl(var(--accent))]" : {
    idle: "text-muted-foreground",
    running: "text-[hsl(var(--primary))]",
    completed: "text-[hsl(var(--primary))]",
    failed: "text-[hsl(var(--danger))]",
    aborted: "text-[hsl(var(--accent))]",
  }[state.status];

  return (
    <header className="codex-topbar codex-glass flex h-14 shrink-0 items-center justify-between gap-3 px-4 sm:px-5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold" title={rawTitle}>{title}</div>
        {prefs?.cwd && <div className="truncate text-[11px] text-muted-foreground" title={prefs.cwd}>{shortPath(prefs.cwd)}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <div className={`session-status-chip flex items-center gap-1.5 text-[11px] capitalize ${statusColor}`}>
          {running && !needsInput ? <Loader2 className="h-3 w-3 animate-spin"/> : <Circle className="h-2 w-2 fill-current"/>}
          {state.isReplayLoading ? "Loading history" : needsInput ? "Input requested" : state.status}
        </div>
        {!state.isReplay && state.liveServiceTier === "priority" && <span className="session-fast-chip" title="Fast service tier confirmed by Codex"><Zap size={12}/>Fast</span>}
        {state.isReplay && <span className="hidden sm:inline rounded-md bg-[hsl(var(--overlay)/0.06)] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">Replay</span>}
        {running && <button onClick={abortActiveStream} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-[hsl(var(--danger))] hover:bg-[hsl(var(--danger)/0.12)] focus-ring"><Square className="h-3 w-3 fill-current"/>Stop</button>}
        <button id="session-inspector-toggle" type="button" className={`codex-icon-button inspector-toggle focus-ring ${inspectorOpen ? "inspector-toggle-active" : ""}`} aria-label={inspectorOpen ? "Hide session details" : "Show session details"} aria-controls="session-inspector" aria-expanded={inspectorOpen} title={inspectorOpen ? "Hide session details" : "Show session details"} onClick={onToggleInspector}>
          {inspectorOpen ? <PanelRightClose size={18}/> : <PanelRightOpen size={18}/>}
        </button>
      </div>
    </header>
  );
}
