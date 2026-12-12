"use client";

/**
 * SessionListItem — 单条会话列表项。
 *
 * 标题（首条用户消息 preview）+ 时间标注（绝对时间 + 相对时间）。
 * cwd 已在组标题展示，此处不再重复。
 */

import type { ThreadItem } from "@/types/api";
import { formatTime, timeAgo } from "@/lib/utils/format";
import { Loader2, MoreHorizontal } from "lucide-react";

interface Props {
  session: ThreadItem;
  active: boolean;
  loading: boolean;
  running?: boolean;
  onClick: () => void;
  onMenu: (event: React.MouseEvent<HTMLElement>) => void;
  /** 项目组内会话缩进；非项目对话顶层列表不缩进 */
  indented?: boolean;
}

export function SessionListItem({ session, active, loading, running = false, onClick, onMenu, indented = true }: Props) {
  return (
    <li className={`sidebar-chat-row group/row ${active ? "sidebar-chat-active" : ""}`} onContextMenu={onMenu}>
      <button
        onClick={onClick}
        aria-current={active ? "true" : undefined}
        title={session.preview}
        className={`sidebar-thread group flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left transition-colors focus-ring ${indented ? "thread-indented" : ""} ${
          active
            ? "thread-selected"
            : ""
        }`}
      >
        <div className="flex-1 min-w-0">
          {/* 标题：首条用户消息 */}
          <div className="text-sm font-normal text-foreground/90 truncate leading-snug">
            {session.preview}
          </div>
          {/* 时间标注：绝对时间 + 相对时间 */}
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[hsl(var(--muted-foreground))]">
            <span className="shrink-0" title={new Date(session.updatedAt).toString()}>
              {formatTime(session.updatedAt)}
            </span>
            <span className="shrink-0 opacity-50">·</span>
            <span className="shrink-0 opacity-80">{timeAgo(session.updatedAt)}</span>
          </div>
        </div>

        {(loading || running) && <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[hsl(var(--primary))]" />}
      </button>
      <button type="button" className="sidebar-more focus-ring" title="Chat options" aria-label={`Chat options: ${session.preview}`} onClick={onMenu}><MoreHorizontal size={16}/></button>
    </li>
  );
}
