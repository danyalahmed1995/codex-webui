type TextDelta = { itemId: string; delta: string };
type Schedule = (flush: () => void) => () => void;

/** Coalesce token bursts without losing text or crossing item boundaries. */
export function createDeltaBuffer(emit: (delta: TextDelta) => void, schedule: Schedule) {
  let pending: TextDelta | undefined;
  let cancel: (() => void) | undefined;
  function flush() {
    cancel?.();
    cancel = undefined;
    const batch = pending;
    pending = undefined;
    if (batch) emit(batch);
  }
  return {
    push(delta: TextDelta) {
      if (!delta.delta) return;
      if (pending && pending.itemId !== delta.itemId) flush();
      pending = { itemId: delta.itemId, delta: (pending?.delta ?? "") + delta.delta };
      if (!cancel) cancel = schedule(flush);
    },
    flush,
    discard() {
      cancel?.();
      cancel = undefined;
      pending = undefined;
    },
  };
}

/** Paint-aligned, adaptive text updates. Reserve browser frames for layout,
 * scrolling and input instead of repainting Markdown at every token burst.
 * A bounded deadline also delivers output while animation frames are throttled. */
export function createTextFrameScheduler(): Schedule {
  let lastPaint = -Infinity;
  let lastFrame = -Infinity;
  let interval = 44;
  let smoothFrames = 0;
  return flush => {
    let frame = 0;
    let timer: ReturnType<typeof setTimeout>;
    let done = false;
    if (performance.now() - lastPaint > 250) {
      interval = 44;
      lastFrame = -Infinity;
      smoothFrames = 0;
    }
    function cancel() {
      done = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    }
    function deliver() {
      if (done) return;
      cancel();
      lastPaint = performance.now();
      flush();
    }
    function tick(now: number) {
      if (done) return;
      const gap = now - lastFrame;
      if (gap > 29 && gap < 180) {
        interval = Math.min(88, interval + 12);
        smoothFrames = 0;
      } else if (gap > 0 && gap <= 22) {
        if (++smoothFrames >= 12) {
          interval = Math.max(40, interval - 4);
          smoothFrames = 0;
        }
      } else smoothFrames = 0;
      lastFrame = now;
      if (now - lastPaint >= interval) deliver();
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    timer = setTimeout(deliver, 92);
    return cancel;
  };
}
