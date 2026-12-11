import type { SseEvent } from "@/types/api";

export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
  Connection: "keep-alive",
};

/** Cancellation of either the HTTP request or response reader must stop the producer.
 * Await each emit so replay cannot buffer an entire archive in the response queue. */
export function createSseResponse(
  producer: (emit: (event: SseEvent) => Promise<void>, signal: AbortSignal) => Promise<void>,
  requestSignal: AbortSignal,
): Response {
  const abort = new AbortController();
  let closed = false;
  let wake: (() => void) | undefined;
  const release = () => { wake?.(); wake = undefined; };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const close = () => {
        if (closed) return;
        closed = true;
        release();
        try { controller.close(); } catch { /* cancelled */ }
      };
      const onAbort = () => { abort.abort(); close(); };
      requestSignal.addEventListener("abort", onAbort, { once: true });
      if (requestSignal.aborted) onAbort();
      const emit = async (event: SseEvent) => {
        while (!closed && !abort.signal.aborted && (controller.desiredSize ?? 0) <= 0) {
          await new Promise<void>(resolve => { wake = resolve; });
        }
        if (closed || abort.signal.aborted) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      void (async () => {
        try { if (!abort.signal.aborted) await producer(emit, abort.signal); }
        catch (err) {
          if (!abort.signal.aborted && !closed) {
            await emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
          }
        } finally {
          requestSignal.removeEventListener("abort", onAbort);
          close();
        }
      })();
    },
    pull() { release(); },
    cancel() { closed = true; abort.abort(); release(); },
  }, { highWaterMark: 8 });
  return new Response(stream, { headers: SSE_HEADERS });
}
