"use client";

import { useCallback, useRef, useState } from "react";
import type { AttachmentRef } from "@/types/api";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_TOTAL } from "@/lib/ui/attachments";

export interface DraftAttachment { id: string; file: File }

export function useAttachmentDrafts(scope: string) {
  const [drafts, setDrafts] = useState<Record<string, DraftAttachment[]>>({});
  const current = useRef(drafts);
  const uploaded = useRef(new WeakMap<File, AttachmentRef>());
  const update = useCallback((next: Record<string, DraftAttachment[]>) => {
    current.current = next;
    setDrafts(next);
  }, []);
  const files = drafts[scope] ?? [];
  const add = useCallback((incoming: readonly File[]) => {
    const list = [...(current.current[scope] ?? [])];
    const errors: string[] = [];
    let size = list.reduce((n, a) => n + a.file.size, 0);
    for (const file of incoming) {
      if (file.size === 0) { errors.push(file.name + ": empty files or folders are not supported."); continue; }
      if (file.size > MAX_ATTACHMENT_BYTES) { errors.push(file.name + ": exceeds 20 MB."); continue; }
      if (list.length >= MAX_ATTACHMENTS || size + file.size > MAX_ATTACHMENT_TOTAL) {
        errors.push("Up to 8 files and 50 MB per message.");
        break;
      }
      list.push({ id: crypto.randomUUID(), file });
      size += file.size;
    }
    update({ ...current.current, [scope]: list });
    return errors.join(" ");
  }, [scope, update]);
  const remove = useCallback((id: string) => {
    update({ ...current.current, [scope]: (current.current[scope] ?? []).filter(a => a.id !== id) });
  }, [scope, update]);
  const clearSent = useCallback((key: string, sent: readonly DraftAttachment[]) => {
    const ids = new Set(sent.map(a => a.id));
    update({ ...current.current, [key]: (current.current[key] ?? []).filter(a => !ids.has(a.id)) });
  }, [update]);
  const migrate = useCallback((previous: string, next: string) => {
    const list = current.current[previous] ?? [];
    if (!list.length || previous === next) return;
    // Never move a draft across user-selected projects; the caller invokes
    // this only when a newly-started thread receives its own session ID.
    update({ ...current.current, [next]: [...(current.current[next] ?? []), ...list], [previous]: [] });
  }, [update]);

  const prepare = useCallback(async (items: readonly DraftAttachment[]): Promise<AttachmentRef[]> => {
    const refs: AttachmentRef[] = [];
    for (const { file } of items) {
      let ref = uploaded.current.get(file);
      if (!ref) {
        const response = await fetch("/api/attachments", {
          method: "POST",
          headers: {
            "content-type": "application/octet-stream",
            "x-codex-webui-upload": "1",
            "x-attachment-name": encodeURIComponent(file.name || "clipboard.png"),
          },
          body: file,
        });
        const result = await response.json().catch(() => null) as AttachmentRef | { error?: string } | null;
        if (!response.ok || !result || !("id" in result)) throw new Error(result && "error" in result ? result.error ?? "Upload failed." : "Upload failed.");
        ref = result;
        uploaded.current.set(file, ref);
      }
      refs.push(ref);
    }
    return refs;
  }, []);
  return { files, add, remove, clearSent, migrate, prepare };
}
