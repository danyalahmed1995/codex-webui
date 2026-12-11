"use client";

/**
 * AppShell — 三栏布局容器。
 *
 * 左栏（Sidebar）：新建会话 + 历史列表
 * 右栏（MainArea）：TopBar 状态条 + 主内容（SessionView / EmptyState） + ConfigPanel
 * 全屏 DiffViewerDialog（受控，由 FileChangeCard 触发）
 *
 * ConfigPanel 统一放在 <main> 下方，这样：
 * - 会话状态：位于 Composer（对话框）下方
 * - 空状态：位于欢迎页下方，便于在发起会话前设置 cwd 等配置
 * 每个会话的 config 独立持久化（见 useConfig 的 per-session 偏好）。
 *
 * 设计：暗色基底，1px 分隔线，无阴影，信息密度高。
 */

import { useState, useCallback, useEffect } from "react";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { SessionInspector } from "./SessionInspector";
import { useShowcaseMode } from "@/components/showcase/showcase-context";
import { SessionView } from "@/components/session/SessionView";
import { EmptyState } from "@/components/session/EmptyState";
import { Composer } from "@/components/session/Composer";
import { DiffViewerDialog } from "@/components/diff/DiffViewerDialog";
import { Toaster } from "@/components/ui/Toaster";
import type { FileChangeItem } from "@/types/api";
import { isLiveStreamActive } from "@/hooks/stream-controller";
import { useActiveSession } from "@/stores/active-session";

export function AppShell() {
  const { state } = useActiveSession();
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (isLiveStreamActive()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const showcase = useShowcaseMode();
  const inspectorKey = showcase ? "codex-webui-showcase-inspector" : "codex-webui-inspector";
  const [inspectorOpen, setInspectorOpen] = useState(false);
  useEffect(() => { try { setInspectorOpen(localStorage.getItem(inspectorKey) === "open"); } catch { /* storage unavailable */ } }, [inspectorKey]);
  const updateInspector = useCallback((open: boolean) => {
    setInspectorOpen(open);
    try { localStorage.setItem(inspectorKey, open ? "open" : "closed"); } catch { /* storage unavailable */ }
    if (!open) document.getElementById("session-inspector-toggle")?.focus();
  }, [inspectorKey]);
  const closeInspector = useCallback(() => updateInspector(false), [updateInspector]);
  const [diffTarget, setDiffTarget] = useState<FileChangeItem | null>(null);

  const openDiff = useCallback((item: FileChangeItem) => setDiffTarget(item), []);
  const closeDiff = useCallback(() => setDiffTarget(null), []);

  const hasContent = state.timeline.length > 0 || state.status !== "idle";

  return (
    <div className="codex-shell flex h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* 左栏 */}
      <Sidebar />

      {/* 右栏 */}
      <div className="codex-main flex flex-1 flex-col min-w-0">
        <TopBar inspectorOpen={inspectorOpen} onToggleInspector={() => updateInspector(!inspectorOpen)} />
        <div className="codex-workspace-body">
          <div className="codex-conversation-column">
            <main className="flex-1 min-h-0 overflow-hidden">
              {hasContent ? <SessionView onOpenDiff={openDiff} /> : <EmptyState />}
            </main>
            {state.error && <div role="alert" className="mx-4 mb-2 max-h-32 overflow-y-auto rounded-lg border border-[hsl(var(--danger)/0.3)] bg-[hsl(var(--danger)/0.08)] px-3 py-2 text-sm whitespace-pre-wrap break-words">{state.error}</div>}
            <Composer />
          </div>
          {inspectorOpen && <>
            <button className="inspector-backdrop" aria-label="Dismiss session details overlay" onClick={closeInspector} />
            <SessionInspector onClose={closeInspector} onOpenDiff={openDiff} />
          </>}
        </div>
      </div>

      {/* 全屏 Diff 查看器 */}
      {diffTarget && (
        <DiffViewerDialog item={diffTarget} onClose={closeDiff} />
      )}

      {/* 全局通知（右下角 toast） */}
      <Toaster />
    </div>
  );
}
