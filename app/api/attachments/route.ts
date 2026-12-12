import { readFile } from "node:fs/promises";
import { AttachmentError, loadAttachment, readAttachmentBody, storeAttachment } from "@/lib/server/attachments";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function failure(error: unknown) {
  return Response.json({ error: error instanceof AttachmentError ? error.message : "Could not access attachment storage." }, {
    status: error instanceof AttachmentError ? error.status : 500,
  });
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (request.headers.get("x-codex-webui-upload") !== "1" || request.headers.get("content-type") !== "application/octet-stream") throw new AttachmentError("Invalid upload request.", 415);
    const encoded = request.headers.get("x-attachment-name");
    if (!encoded || encoded.length > 4096) throw new AttachmentError("Invalid filename.");
    let name: string;
    try { name = decodeURIComponent(encoded); } catch { throw new AttachmentError("Invalid filename."); }
    const bytes = await readAttachmentBody(request);
    const ref = await storeAttachment(name, bytes);
    return Response.json(ref, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const ref = await loadAttachment(url.searchParams.get("id") ?? "");
    const inline = ref.image && url.searchParams.get("download") !== "1";
    const bytes = await readFile(ref.path);
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": inline ? ref.mime : "application/octet-stream",
      "Content-Disposition": (inline ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(ref.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)),
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    } });
  } catch (error) { return failure(error); }
}
