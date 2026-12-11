"use client";

import { useRef } from "react";
import { Folder, MessageSquare, RotateCcw, Trash2, X } from "lucide-react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type { TrashEntry } from "@/lib/ui/session-trash";

export function SessionTrash({ entries, onRestore }: { entries: TrashEntry[]; onRestore: (entry: TrashEntry) => void }) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className="session-trash-toggle focus-ring" onClick={() => dialog.current?.showModal()}><Trash2 size={15}/>{t("sessions.trash")}{entries.length > 0 && <span className="ml-auto text-xs opacity-60">{entries.length}</span>}</button>
    <dialog ref={dialog} className="appearance-dialog codex-effects" aria-labelledby="trash-heading"
      onClick={e => { if (e.target === dialog.current) dialog.current?.close(); }}>
      <div className="appearance-content">
        <header className="appearance-heading">
          <div><h2 id="trash-heading">{t("sessions.trash")}</h2><p>{t("sessions.trashDescription")}</p></div>
          <button type="button" className="codex-icon-button focus-ring" aria-label={t("sessions.closeTrash")} onClick={() => dialog.current?.close()}><X size={19}/></button>
        </header>
        {entries.length === 0 ? <p className="py-5 text-center text-sm text-muted-foreground">{t("sessions.trashEmpty")}</p> :
          <ul className="divide-y divide-[hsl(var(--border-subtle))]">
            {entries.map(entry => <li key={entry.kind + ":" + entry.id} className="flex items-center gap-3 py-3">
              {entry.kind === "project" ? <Folder size={17} className="shrink-0 text-muted-foreground"/> : <MessageSquare size={17} className="shrink-0 text-muted-foreground"/>}
              <div className="min-w-0 flex-1"><p className="truncate text-sm" title={entry.title}>{entry.title}</p><p className="truncate text-xs text-muted-foreground" title={entry.cwd}>{entry.cwd}</p></div>
              <button type="button" className="appearance-action focus-ring flex items-center gap-1.5" onClick={() => onRestore(entry)}><RotateCcw size={13}/>{t("sessions.restore")}</button>
            </li>)}
          </ul>}
        <footer className="appearance-footer justify-end"><button type="button" className="appearance-action focus-ring" onClick={() => dialog.current?.close()}>{t("appearance.done")}</button></footer>
      </div>
    </dialog>
  </>;
}
