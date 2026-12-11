"use client";

/**
 * SessionList — 历史会话列表。
 *
 * SWR 拉取，点击加载回放。按 cwd（项目）分组展示，组标题显示项目名。
 *
 * 项目文件夹交互：
 * - 点击项目：将 cwd 切换为该项目；若当前会话不属于该项目则开启新会话
 * - 悬停时右侧显示「+」新建对话按钮：设置 cwd 并 RESET 会话
 * - 点击历史会话：先把该会话的 cwd 写入其独立偏好，再开始回放
 * - 右键弹出上下文菜单：新建对话
 */

import { useSessionList } from "@/hooks/useSessionList";
import { useReplayStream } from "@/hooks/useReplayStream";
import { useConfig } from "@/hooks/useConfig";
import { useActiveSession } from "@/stores/active-session";
import { SessionListItem } from "./SessionListItem";
import { MessageSquare, RefreshCw, Search, Folder, Plus, Loader2, MoreHorizontal } from "lucide-react";
import { useState, useMemo, useCallback, useEffect } from "react";
import type { ThreadItem } from "@/types/api";
import {
  isStandaloneConversationCwd,
  projectName,
  normalizeCwd,
} from "@/lib/utils/format";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { confirmSessionNavigation, isLiveStreamActive } from "@/hooks/stream-controller";
import { SessionActions, menuTarget, type ActionMenuTarget } from "./SessionActions";
import { SessionTrash } from "./SessionTrash";
import { useShowcaseMode } from "@/components/showcase/showcase-context";
import { parseTrash, projectKey, visibleSessions, updateTrash, TRASH_KEY, SHOWCASE_TRASH_KEY, type TrashEntry } from "@/lib/ui/session-trash";
import { resolveProjectSelection } from "@/lib/session/project-selection";

export function SessionList() {
  const { t } = useLanguage();
  const { updatePrefs, prefs } = useConfig();
  const showcase = useShowcaseMode();
  const trashKey = showcase ? SHOWCASE_TRASH_KEY : TRASH_KEY;
  const [trash, setTrash] = useState<TrashEntry[]>([]);
  const [menu, setMenu] = useState<ActionMenuTarget | null>(null);
  const [trashError, setTrashError] = useState("");
  const closeMenu = useCallback(() => setMenu(null), []);
  useEffect(() => {
    const sync = () => { try { setTrash(parseTrash(localStorage.getItem(trashKey))); } catch { /* storage unavailable */ } };
    sync();
    const storage = (e: StorageEvent) => { if (e.key === trashKey || e.key === null) sync(); };
    window.addEventListener("storage", storage);
    return () => window.removeEventListener("storage", storage);
  }, [trashKey]);
  const [q, setQ] = useState("");
  const [section, setSection] = useState<"projects" | "standalone">("projects");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(100);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(q.trim()); setLimit(100); }, 250);
    return () => window.clearTimeout(timer);
  }, [q]);
  const { sessions: allSessions, hasMore, error, isLoading, isValidating, mutate } = useSessionList(undefined, query || undefined, limit);
  const { replay, isReplaying } = useReplayStream();
  const { state, dispatch } = useActiveSession();
  const activeSessionId = state.resumeSessionId || state.threadId;
  const sessions = useMemo(() => visibleSessions(allSessions, trash), [allSessions, trash]);
  const locked = state.status === "running" || state.isReplayLoading;

  function saveTrash(entry: TrashEntry, restore = false): boolean {
    try {
      const next = updateTrash(parseTrash(localStorage.getItem(trashKey)), entry, restore);
      localStorage.setItem(trashKey, JSON.stringify(next));
      setTrash(next);
      setTrashError("");
      return true;
    } catch {
      setTrashError(t("sessions.trashError"));
      return false;
    }
  }

  function removeEntry(entry: TrashEntry) {
    if (locked || isLiveStreamActive()) return;
    const message = t(entry.kind === "project" ? "sessions.confirmProject" : "sessions.confirmChat");
    if (!window.confirm(entry.title + "\n\n" + message)) return;
    if (!saveTrash(entry)) return;
    const activeCwd = allSessions.find(s => s.id === activeSessionId)?.cwd ?? state.sessionMeta?.cwd ?? prefs?.cwd ?? "";
    if (entry.kind === "chat" ? entry.id === activeSessionId : projectKey(entry.cwd) === projectKey(activeCwd)) {
      confirmSessionNavigation();
      if (entry.kind === "project") updatePrefs({ cwd: "" }, null);
      dispatch({ type: "RESET" });
      dispatch({ type: "SET_RESUME", sessionId: null });
    }
  }

  function openChatMenu(session: ThreadItem, event: React.MouseEvent<HTMLElement>) {
    setMenu(menuTarget({ kind: "chat", id: session.id, title: session.preview.slice(0, 240), cwd: session.cwd }, event));
  }

  function openProjectMenu(cwd: string, event: React.MouseEvent<HTMLElement>) {
    setMenu(menuTarget({ kind: "project", id: projectKey(cwd), title: projectName(cwd), cwd }, event));
  }
  // 同一浏览器只允许一个活跃流；回放加载和真实任务运行分开呈现。
  const runningSessionId = state.status === "running" && !state.isReplay ? activeSessionId : null;

  // 在指定项目下新建对话：设置 cwd + 重置会话状态
  const newSessionForCwd = useCallback(
    (cwd: string) => {
      if (!confirmSessionNavigation()) return;
      // 明确写入 default，不能依赖 RESET 后的 React 重渲染时序。
      updatePrefs({ cwd }, null);
      dispatch({ type: "RESET" });
      dispatch({ type: "SET_RESUME", sessionId: null });
    },
    [updatePrefs, dispatch],
  );

  // 点击项目本身：如果当前会话属于该项目，只修正该会话的 cwd；
  // 否则切换到项目默认 cwd 并清空旧会话，避免把旧项目会话续接到新项目。
  const selectProject = useCallback(
    (cwd: string, items: ThreadItem[]) => {
      const selection = resolveProjectSelection(
        activeSessionId,
        items.map((item) => item.id).concat(state.sessionMeta?.cwd === cwd ? [activeSessionId ?? ""] : []),
      );
      if (selection.resetSession) {
        if (!confirmSessionNavigation()) return;
        dispatch({ type: "RESET" });
        dispatch({ type: "SET_RESUME", sessionId: null });
      }
      updatePrefs({ cwd }, selection.targetSessionId);
    },
    [activeSessionId, dispatch, updatePrefs, state.sessionMeta?.cwd],
  );

  // 点击历史会话时立即同步 cwd；回放事件稍后到达，不能让旧项目配置短暂保留。
  const pickSession = useCallback(
    (session: ThreadItem) => {
      if (session.id === activeSessionId && state.status === "running" && !state.isReplay) return;
      if (!confirmSessionNavigation()) return;
      updatePrefs({ cwd: session.cwd }, session.id);
      replay(session.id);
    },
    [replay, updatePrefs, activeSessionId, state.status, state.isReplay],
  );

  // 按 cwd 分组（保持组内按 updatedAt 降序，组间按组内最新会话时间降序）
  //
  // Windows 路径不区分大小写，`d:\Projects\foo` 与 `D:\Projects\foo` 是同一项目。
  // 分组 key 用 normalizeCwd(cwd).toLowerCase() 做大小写无关比较，
  // 显示路径用 normalizeCwd 统一首字母大写，避免出现两个同名条目。
  const { projectGroups, standaloneSessions } = useMemo(() => {
    const map = new Map<string, { displayCwd: string; items: ThreadItem[] }>();
    const standalone: ThreadItem[] = [];
    for (const s of sessions) {
      const rawCwd = s.cwd || "(no project)";
      if (isStandaloneConversationCwd(rawCwd)) {
        standalone.push(s);
        continue;
      }
      const key = projectKey(rawCwd);
      if (!map.has(key)) map.set(key, { displayCwd: normalizeCwd(rawCwd), items: [] });
      map.get(key)!.items.push(s);
    }
    // 每组内部已由 API 返回降序，无需再排
    // 组间按组内最新 updatedAt 降序
    const projects = Array.from(map.values())
      .map(({ displayCwd, items }) => [displayCwd, items] as [string, ThreadItem[]])
      .sort((a, b) => {
        const ta = a[1][0]?.updatedAt || "";
        const tb = b[1][0]?.updatedAt || "";
        return tb.localeCompare(ta);
      });
    return { projectGroups: projects, standaloneSessions: standalone };
  }, [sessions]);

  return (
    <div className="flex h-full flex-col">
      {/* 搜索框 */}
      <div className="sidebar-search px-3 pb-2">
        <div className="flex items-center gap-2">
          <div className="sidebar-search-input flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2">
            <Search className="h-3.5 w-3.5 text-[hsl(var(--muted-foreground))]" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("sessions.search")}
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-[hsl(var(--muted-foreground))] outline-none"
            />
          </div>
          <button
            onClick={() => mutate()}
            className="rounded-md border border-[hsl(var(--overlay)/0.1)] p-1.5 text-[hsl(var(--muted-foreground))] hover:text-foreground hover:bg-[hsl(var(--overlay)/0.05)] transition-colors focus-ring"
            title={t("common.refresh")}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* 项目 / 非项目对话：两个独立的顶层视图 */}
      <div
        className="sidebar-tabs grid grid-cols-2 gap-1 px-3 pb-3"
        role="tablist"
        aria-label={t("sessions.categories")}
      >
        <button
          type="button"
          role="tab"
          aria-selected={section === "projects"}
          onClick={() => setSection("projects")}
          className={`flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors focus-ring ${
            section === "projects"
              ? "bg-[hsl(var(--overlay)/0.08)] text-foreground shadow-sm"
              : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--overlay)/0.04)] hover:text-foreground"
          }`}
        >
          <Folder className="h-3.5 w-3.5" />
          {t("sessions.projects")}
          <span className="text-[10px] tabular-nums opacity-60">{projectGroups.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "standalone"}
          onClick={() => setSection("standalone")}
          className={`flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors focus-ring ${
            section === "standalone"
              ? "bg-[hsl(var(--overlay)/0.08)] text-foreground shadow-sm"
              : "text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--overlay)/0.04)] hover:text-foreground"
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          {t("sessions.chats")}
          <span className="text-[10px] tabular-nums opacity-60">{standaloneSessions.length}</span>
        </button>
      </div>

      {/* 列表 */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {error && <div role="alert" className="mx-3 my-2 rounded-lg border border-[hsl(var(--danger)/0.25)] p-3 text-xs"><p>Could not refresh conversations.</p><button className="mt-2 underline" onClick={() => void mutate()}>Retry</button></div>}
        {isLoading && sessions.length === 0 ? (
          <div className="px-3 py-4 text-center font-mono text-xs text-[hsl(var(--muted-foreground))]">
            loading…
          </div>
        ) : section === "projects" && projectGroups.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <Folder className="mx-auto mb-2 h-5 w-5 text-[hsl(var(--muted-foreground))]" />
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              {q ? t("sessions.noProjectMatches") : t("sessions.noProjects")}
            </p>
          </div>
        ) : section === "standalone" && standaloneSessions.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <MessageSquare className="mx-auto mb-2 h-5 w-5 text-[hsl(var(--muted-foreground))]" />
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              {q ? t("sessions.noChatMatches") : t("sessions.noChats")}
            </p>
          </div>
        ) : section === "projects" ? (
          <div className="px-2 py-1">
            {projectGroups.map(([cwd, items]) => (
              <SessionGroup
                key={cwd}
                cwd={cwd}
                items={items}
                activeId={activeSessionId}
                replayingId={isReplaying ? state.threadId : null}
                runningSessionId={runningSessionId}
                onPick={pickSession}
                onNewSession={newSessionForCwd}
                onSelectProject={selectProject}
                onChatMenu={openChatMenu}
                onProjectMenu={openProjectMenu}
              />
            ))}
          </div>
        ) : (
          <ul className="px-2 py-1">
            {standaloneSessions.map((session) => (
              <SessionListItem
                key={session.id}
                session={session}
                active={(state.resumeSessionId || state.threadId) === session.id}
                loading={isReplaying && state.threadId === session.id}
                running={runningSessionId === session.id}
                onClick={() => pickSession(session)}
                onMenu={event => openChatMenu(session, event)}
                indented={false}
              />
            ))}
          </ul>
        )}
        {hasMore && <button className="mx-3 my-3 w-[calc(100%-1.5rem)] rounded-lg border border-[hsl(var(--border))] py-2 text-xs focus-ring" disabled={isValidating} onClick={() => setLimit(v => v + 100)}>{isValidating ? "Loading…" : "Load more conversations"}</button>}
      </div>
      {trashError && <p role="alert" className="px-3 py-2 text-xs text-[hsl(var(--danger))]">{trashError}</p>}
      <SessionTrash entries={trash} onRestore={entry => { saveTrash(entry, true); }} />
      {menu && <SessionActions target={menu} locked={locked} onClose={closeMenu} onRemove={removeEntry} onNew={newSessionForCwd}/>}
    </div>
  );
}

interface SessionGroupProps {
  cwd: string;
  items: ThreadItem[];
  activeId: string | null;
  replayingId: string | null;
  runningSessionId: string | null;
  onPick: (session: ThreadItem) => void;
  onNewSession: (cwd: string) => void;
  onSelectProject: (cwd: string, items: ThreadItem[]) => void;
  onChatMenu: (session: ThreadItem, event: React.MouseEvent<HTMLElement>) => void;
  onProjectMenu: (cwd: string, event: React.MouseEvent<HTMLElement>) => void;
}

function SessionGroup({
  cwd,
  items,
  activeId,
  replayingId,
  runningSessionId,
  onPick,
  onNewSession,
  onSelectProject,
  onChatMenu,
  onProjectMenu,
}: SessionGroupProps) {
  const { t } = useLanguage();
  // 默认折叠（用户要求：项目菜单默认不展开）
  const [collapsed, setCollapsed] = useState(() => !items.some(item => item.id === activeId));
  const name = projectName(cwd);
  const hasRunningSession = items.some((item) => item.id === runningSessionId);
  const containsActive = items.some(item => item.id === activeId);
  useEffect(() => { if (activeId && containsActive) setCollapsed(false); }, [activeId, containsActive]);

  return (
    <div className="mb-0.5">
      <div className="sidebar-project-row group/row" onContextMenu={event => onProjectMenu(cwd, event)}>
      <button
        onClick={() => {
          onSelectProject(cwd, items);
          setCollapsed((v) => !v);
        }}
        className="sidebar-project group flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors focus-ring"
        title={cwd}
      >
        <Folder className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />
        <div className="flex-1 min-w-0">
          {/* 项目标题：微软雅黑（跟随 --font-sans），移除 font-mono/uppercase/tracking */}
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground/90">
              {name}
            </span>
            <span className="shrink-0 text-xs text-[hsl(var(--muted-foreground))]/60">
              {items.length}
            </span>
            {hasRunningSession && (
              <Loader2
                className="h-3 w-3 shrink-0 animate-spin text-[hsl(var(--primary))]"
                aria-label="Running task"
              />
            )}
          </div>
          {/* 文件夹路径：标题下方显示完整 cwd，小字号淡色，超长截断 */}
          <div
            className="sr-only"
            title={cwd}
          >
            {cwd}
          </div>
        </div>
        <span className={`shrink-0 text-xs text-muted-foreground transition-transform ${collapsed ? "" : "rotate-90"}`}>›</span>
      </button>
      <button type="button" className="sidebar-more focus-ring" title={t("sessions.newChat")} aria-label={`${t("sessions.newChat")}: ${name}`} onClick={() => onNewSession(cwd)}><Plus size={14}/></button>
      <button type="button" className="sidebar-more focus-ring" title={t("sessions.actions")} aria-label={`Project options: ${name}`} onClick={event => onProjectMenu(cwd, event)}><MoreHorizontal size={16}/></button>
      </div>
      {!collapsed && (
        <ul className="sidebar-threads">
          {items.map((s) => (
            <SessionListItem
              key={s.id}
              session={s}
              active={activeId === s.id}
              loading={replayingId === s.id}
              running={runningSessionId === s.id}
              onClick={() => onPick(s)}
              onMenu={event => onChatMenu(s, event)}
            />
          ))}
        </ul>
      )}

    </div>
  );
}
