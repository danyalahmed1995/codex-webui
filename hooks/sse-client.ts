import type { SseEvent } from "@/types/api";

/** Cancel a pending reader on abort; never deliver buffered frames from a cancelled stream. */
export async function consumeSseStream(
  response: Response, onEvent: (event: SseEvent) => void, signal: AbortSignal,
): Promise<void> {
  if (!response.body) throw new Error("response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  let reachedEnd = false;
  try {
    if (signal.aborted) { cancel(); return; }
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (signal.aborted) break;
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // Support CRLF and LF without losing delimiters split between chunks.
      let match: RegExpExecArray | null;
      while (!signal.aborted && (match = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const event = parseSseFrame(frame);
        if (event) onEvent(event);
      }
      if (done) { reachedEnd = true; break; }
    }
    if (!signal.aborted && buffer.trim()) {
      const event = parseSseFrame(buffer);
      if (event) onEvent(event);
    }
  } finally {
    if (!reachedEnd) cancel();
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
function parseSseFrame(frame: string): SseEvent | null {
  const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).replace(/^ /, "")).join("\n");
  if (!data) return null;
  try {
    const value = JSON.parse(data);
    return value && typeof value === "object" && typeof value.type === "string" ? value as SseEvent : null;
  } catch { throw new Error("Received a malformed Codex stream event"); }
}
