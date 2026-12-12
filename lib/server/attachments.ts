import { randomUUID } from "node:crypto";
import { mkdir, lstat, readFile, realpath, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { codexHome } from "@/lib/rollout/paths";
import type { AttachmentRef } from "@/types/api";
import { ATTACHMENT_DIRECTORY, ATTACHMENT_ID, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_TOTAL, validateAttachmentIds } from "@/lib/ui/attachments";

export class AttachmentError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function safeAttachmentName(name: string): string {
  const basename = name.split(/[\\/]/).at(-1) ?? "";
  // Disallow line breaks, markup and separators in the Codex attachment header.
  const cleaned = basename.normalize("NFC").replace(/[^\p{L}\p{N} ._()-]/gu, "_").trim().replace(/^\.+|[. ]+$/g, "");
  let result = "";
  for (const ch of cleaned) {
    if (Buffer.byteLength(result + ch) > 190) break;
    result += ch;
  }
  return result.replace(/[. ]+$/g, "") || "attachment";
}

export function detectImageMime(data: Uint8Array): string | null {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return "image/jpeg";
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (b.length >= 6 && ["GIF87a","GIF89a"].includes(b.toString("ascii",0,6))) return "image/gif";
  return null;
}

async function storageRoot(create = false): Promise<string> {
  const root = path.join(codexHome(), ATTACHMENT_DIRECTORY);
  if (create) await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new AttachmentError("Invalid attachment storage directory.", 403);
  return realpath(root);
}

/** Only accept uploads from explicit local requests. Bound memory even when
 * a client omits Content-Length or sends chunked data. */
export async function readAttachmentBody(request: Request): Promise<Uint8Array> {
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_ATTACHMENT_BYTES)) throw new AttachmentError("File exceeds the 20 MB limit.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new AttachmentError("No file was provided.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ATTACHMENT_BYTES) throw new AttachmentError("File exceeds the 20 MB limit.", 413);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (total === 0) throw new AttachmentError("Empty files cannot be attached.");
  return Buffer.concat(chunks, total);
}

export async function storeAttachment(name: string, bytes: Uint8Array): Promise<AttachmentRef> {
  if (!bytes.byteLength || bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new AttachmentError("Invalid file size.", 413);
  const root = await storageRoot(true);
  const id = randomUUID();
  const directory = path.join(root, id);
  const safeName = safeAttachmentName(name);
  const imageMime = detectImageMime(bytes);
  const extension = imageMime === "image/jpeg" ? ".jpg" : imageMime ? "." + imageMime.split("/")[1] : "";
  const actualName = "file-" + (extension ? safeName.replace(/\.[a-z0-9]{1,8}$/i, "") + extension : /\.(png|jpe?g|gif|webp)$/i.test(safeName) ? safeName + ".bin" : safeName);
  const ref: AttachmentRef = {
    id, name: safeName, path: path.join(directory, actualName),
    mime: imageMime ?? "application/octet-stream", size: bytes.byteLength, image: !!imageMime,
  };
  await mkdir(directory, { mode: 0o700 });
  try {
    await writeFile(ref.path, bytes, { mode: 0o600, flag: "wx" });
    await writeFile(path.join(directory, "manifest.json"), JSON.stringify({ ...ref, path: actualName }), { mode: 0o600, flag: "wx" });
    return ref;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function loadAttachment(id: string): Promise<AttachmentRef> {
  if (!ATTACHMENT_ID.test(id)) throw new AttachmentError("Invalid attachment ID.");
  try {
    const root = await storageRoot();
    const directory = path.join(root, id);
    if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw Error("invalid directory");
    const manifest = path.join(directory, "manifest.json");
    const info = await lstat(manifest);
    if (!info.isFile() || info.size > 8192) throw Error("invalid manifest");
    const ref = JSON.parse(await readFile(manifest, "utf8")) as AttachmentRef;
    if (ref.id !== id || typeof ref.path !== "string" || !/^file-[^/\\]+$/.test(ref.path) ||
      typeof ref.name !== "string" || safeAttachmentName(ref.name) !== ref.name) throw Error("invalid manifest");
    const target = path.join(directory, ref.path);
    const stat = await lstat(target);
    if (!stat.isFile() || stat.size !== ref.size || stat.size <= 0 || stat.size > MAX_ATTACHMENT_BYTES || await realpath(target) !== target) throw Error("invalid file");
    if (ref.image && !["image/png","image/jpeg","image/gif","image/webp"].includes(ref.mime)) throw Error("invalid type");
    return { ...ref, path: target };
  } catch { throw new AttachmentError("An attached file is missing or inaccessible. Please attach it again.", 404); }
}

export async function resolveAttachments(ids?: string[]): Promise<AttachmentRef[]> {
  const error = validateAttachmentIds(ids);
  if (error) throw new AttachmentError(error);
  const refs = await Promise.all((ids ?? []).map(loadAttachment));
  if (refs.reduce((sum, ref) => sum + ref.size, 0) > MAX_ATTACHMENT_TOTAL) throw new AttachmentError("Attachments exceed the 50 MB message limit.", 413);
  return refs;
}

type CodexInput = { type: "text"; text: string; text_elements: [] } | { type: "localImage"; path: string };

/** Use Codex's native localImage input and the desktop client's established
 * file-reference header. Never interpolate filenames into shell commands. */
export function buildAttachmentInput(prompt: string, refs: readonly AttachmentRef[]): CodexInput[] {
  const text = refs.length
    ? "# Files mentioned by the user:\n\n" + refs.map(ref => "## " + ref.name + ": " + ref.path).join("\n") +
      "\n\n## My request for Codex:\n" + prompt
    : prompt;
  return [{ type: "text", text, text_elements: [] }, ...refs.filter(ref => ref.image).map(ref => ({ type: "localImage" as const, path: ref.path }))];
}
