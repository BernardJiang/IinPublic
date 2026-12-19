/**
 * Taking Gun listeners off again. Gun removes a `once` listener only when an answer comes, and a
 * `map().once` or an `on` listener never by itself: one that is not taken off stays on its chain
 * forever, and every later message on that chain walks all of them (`Object.keys(cat.any)` in
 * Gun's `input`). An idle web worker kept ~10,000 on one chain after a day and grew to 1.9 GB
 * (2026-12-18/19).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Runs `register` (which adds listeners to `ref`'s chain, e.g. `ref.once(cb)`) and returns how to
 * take exactly those listeners off. Safe to call more than once and after Gun removed them itself.
 */
export function listenersAddedBy(ref: any, register: () => void): () => void {
  const cat = ref?._;
  const before = new Set(Object.keys(cat?.any ?? {}));
  register();
  const added = Object.keys(cat?.any ?? {}).filter((id) => !before.has(id));
  return () => {
    for (const id of added.splice(0)) {
      const listener = cat?.any?.[id];
      if (typeof listener?.off === 'function') listener.off();
      else if (cat?.any) delete cat.any[id];
    }
  };
}

