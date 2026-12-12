import type { AttachmentRef, UserMessageItem } from "@/types/api";

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 8;
export const MAX_ATTACHMENT_TOTAL = 50 * 1024 * 1024;
export const ATTACHMENT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const ATTACHMENT_DIRECTORY = "webui-attachments";

export function validateAttachmentIds(ids: unknown): string | null {
  if (ids === undefined) return null;
  if (!Array.isArray(ids) || ids.length > MAX_ATTACHMENTS ||
      ids.some(id => typeof id !== "string" || !ATTACHMENT_ID.test(id)) ||
      new Set(ids).size !== ids.length) return "Invalid attachment selection.";
  return null;
}

export function attachmentUrl(id: string, download = false): string {
  return "/api/attachments?id=" + encodeURIComponent(id) + (download ? "&download=1" : "");
}

export function storedAttachmentId(filePath: string): string | null {
  const parts = filePath.replace(/\\/g, "/").split("/");
  const index = parts.lastIndexOf(ATTACHMENT_DIRECTORY);
  return index >= 0 && parts.length === index + 3 && ATTACHMENT_ID.test(parts[index + 1]) &&
    /^file-[^/]+$/.test(parts[index + 2]) ? parts[index + 1] : null;
}

export function storedImageUrls(attachments: Array<{ path: string }>): string[] {
  return attachments.flatMap(a => {
    const id = storedAttachmentId(a.path);
    return id && /\.(png|jpe?g|webp|gif)$/i.test(a.path) ? [attachmentUrl(id)] : [];
  });
}

export function displayAttachments(refs: readonly AttachmentRef[]): Pick<UserMessageItem, "images" | "attachments"> {
  return {
    images: refs.filter(a => a.image).map(a => attachmentUrl(a.id)),
    attachments: refs.map(a => ({ name: a.name, path: a.path })),
  };
}

export function fileSizeLabel(size: number): string {
  return size >= 1024 * 1024 ? (size / (1024 * 1024)).toFixed(1) + " MB" :
    size >= 1024 ? Math.ceil(size / 1024) + " KB" : size + " B";
}

export function imagePreviewCandidate(file: Pick<File, "type" | "name">): boolean {
  return /^image\/(png|jpeg|webp|gif)$/i.test(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
}
