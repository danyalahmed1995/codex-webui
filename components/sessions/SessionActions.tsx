"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FolderMinus, Plus, Trash2 } from "lucide-react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type { TrashEntry } from "@/lib/ui/session-trash";

export type ActionMenuTarget = { entry: TrashEntry; x: number; y: number; trigger: HTMLElement };
export function menuTarget(entry: TrashEntry, event: React.MouseEvent<HTMLElement>): ActionMenuTarget {
  event.preventDefault();
  event.stopPropagation();
  const bounds = event.currentTarget.getBoundingClientRect();
  const x = event.type === "contextmenu" ? event.clientX : bounds.right;
  const y = event.type === "contextmenu" ? event.clientY : bounds.bottom + 4;
  return { entry, x: Math.max(8, Math.min(x - (event.type === "contextmenu" ? 0 : 200), window.innerWidth - 208)), y: Math.max(8, Math.min(y, window.innerHeight - 106)), trigger: event.currentTarget };
}

export function SessionActions({ target, locked, onClose, onRemove, onNew }: {
  target: ActionMenuTarget; locked: boolean; onClose: () => void;
  onRemove: (entry: TrashEntry) => void; onNew: (cwd: string) => void;
}) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const outside = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { onClose(); target.trigger.focus(); }
    };
    const close = () => onClose();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [onClose, target]);

  const project = target.entry.kind === "project";
  return createPortal(
    <div ref={ref} className="session-action-menu codex-effects" style={{ left: target.x, top: target.y }} aria-label={t("sessions.actions")}>
      {project && <button type="button" className="session-menu-item focus-ring" onClick={() => { onClose(); onNew(target.entry.cwd); }}><Plus size={15}/>{t("sessions.newChat")}</button>}
      <button type="button" className="session-menu-item session-menu-danger focus-ring" disabled={locked} title={locked ? t("sessions.finishFirst") : undefined}
        onClick={() => { onClose(); onRemove(target.entry); }}>
        {project ? <FolderMinus size={15}/> : <Trash2 size={15}/>}
        {t(project ? "sessions.removeProject" : "sessions.deleteChat")}
      </button>
    </div>, document.body
  );
}
