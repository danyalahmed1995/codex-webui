type TextDelta = { itemId: string; delta: string };

/** Isolate changing assistant text from the large conversation reducer.
 * Only the currently streaming Markdown subscribes to these snapshots. */
export function createLiveAssistantStore() {
  const values = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  const notify = (id: string) => listeners.get(id)?.forEach(listener => listener());
  return {
    read(id: string): string | undefined { return values.get(id); },
    publish(id: string, text: string) {
      if (values.get(id) === text) return;
      values.delete(id);
      values.set(id, text);
      notify(id);
      // A small handoff window avoids flashing an older snapshot while React
      // commits the authoritative item or mounts the next streaming message.
      while (values.size > 4) {
        const first = values.keys().next().value as string;
        values.delete(first);
        notify(first);
      }
    },
    subscribe(id: string, listener: () => void) {
      const set = listeners.get(id) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(id, set);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(id) === set) listeners.delete(id);
      };
    },
    clear() {
      const ids = [...values.keys()];
      values.clear();
      ids.forEach(notify);
    },
  };
}

export const liveAssistantText = createLiveAssistantStore();

/** The reducer receives the first delta and any unfinished remainder when an
 * item/turn ends. Normal completion supplies the exact authoritative text.
 * The live view receives all text without re-rendering the global context. */
export function createLiveTextChannel(
  commit: (delta: TextDelta) => void,
  publish: (id: string, text: string) => void,
) {
  let active: { itemId: string; text: string; committed: number } | undefined;
  function finish() {
    if (!active) return;
    const item = active;
    active = undefined;
    const delta = item.text.slice(item.committed);
    if (delta) commit({ itemId: item.itemId, delta });
  }
  return {
    append(delta: TextDelta) {
      if (!delta.delta) return;
      if (active?.itemId !== delta.itemId) {
        finish();
        active = { itemId: delta.itemId, text: delta.delta, committed: delta.delta.length };
        publish(delta.itemId, delta.delta);
        commit(delta);
      } else {
        active.text += delta.delta;
        publish(active.itemId, active.text);
      }
    },
    complete(id: string, finalText?: string) {
      if (active?.itemId !== id) return;
      if (finalText !== undefined) publish(id, finalText);
      active = undefined;
    },
    finish,
    discard() { active = undefined; },
  };
}
