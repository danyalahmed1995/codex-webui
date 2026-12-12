"use client";

import { memo, useEffect, useState } from "react";
import { File, X } from "lucide-react";
import type { DraftAttachment } from "@/hooks/useAttachmentDrafts";
import { fileSizeLabel, imagePreviewCandidate } from "@/lib/ui/attachments";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export const AttachmentPreview = memo(function AttachmentPreview({ attachment, disabled, onRemove }: {
  attachment: DraftAttachment; disabled: boolean; onRemove: (id: string) => void;
}) {
  const { t } = useLanguage();
  const { file, id } = attachment;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!imagePreviewCandidate(file)) return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return (
    <div className="composer-attachment" title={file.name}>
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="composer-attachment-thumbnail" src={url} alt={file.name} onError={() => setFailed(true)}/>
      ) : <span className="composer-attachment-icon"><File size={18}/></span>}
      <span className="composer-attachment-label">
        <span className="block truncate text-xs font-medium">{file.name}</span>
        <span className="block truncate text-[10px] text-muted-foreground">{fileSizeLabel(file.size)}</span>
      </span>
      <button type="button" className="composer-attachment-remove focus-ring" disabled={disabled} aria-label={t("attachments.remove") + ": " + file.name} onClick={() => onRemove(id)}><X size={14}/></button>
    </div>
  );
});
