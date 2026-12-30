/**
 * The same rule for records that arrive through the shared graph: `users/<id>` may not give an ID other keys
 * (UserKeyRegistry). Everything else in the message passes, and is relayed, as it came.
 */
import type { UserKeyRegistry } from './user-key-registry';

/* eslint-disable @typescript-eslint/no-explicit-any */

const USER_RECORD = /^users\/([^/]+)$/;

/** The message without keys that do not belong to the record's ID; null when nothing is left of it. */
export function withoutForeignKeys(msg: any, registry: Pick<UserKeyRegistry, 'accepts'>): any | null {
  if (!msg?.put || typeof msg.put !== 'object') return msg;
  const put: Record<string, any> = { ...msg.put };
  let changed = false;
  for (const [soul, node] of Object.entries<any>(msg.put)) {
    const id = USER_RECORD.exec(soul)?.[1];
    if (!id || !node || typeof node !== 'object' || (!('pub' in node) && !('epub' in node))) continue;
    // A full pair may be the first of this ID; one key alone never is, and passes only next to a known one.
    if (registry.accepts(id, { pub: node.pub, epub: node.epub })) continue;
    const { pub: _pub, epub: _epub, ...rest } = node;
    changed = true;
    if (Object.keys(rest).every((key) => key === '_')) { delete put[soul]; continue; }
    if (rest._?.['>']) {
      const { pub: _pubState, epub: _epubState, ...states } = rest._['>'];
      rest._ = { ...rest._, '>': states };
    }
    put[soul] = rest;
  }
  if (!changed) return msg;
  if (!Object.keys(put).length) return null;
  // Neither Gun's hash of the message nor its ready-made text fits any more.
  const { _: meta, '##': _hash, ...fields } = msg;
  const { raw: _raw, $put: _put, ...routing } = meta ?? {};
  return { ...fields, put, ...(Object.keys(routing).length ? { _: Object.assign(function () { /* Gun metadata */ }, routing) } : {}) };
}

/** Must run before the hub's Gun is made. Socket messages pass `mesh.hear.one` before the graph takes them in. */
export function installUserKeyGuard(Gun: any, registry: Pick<UserKeyRegistry, 'accepts'>): void {
  Gun.on('create', function (this: any, root: any) {
    this.to.next(root);
    const mesh = root.opt?.mesh;
    if (typeof mesh?.hear?.one !== 'function' || mesh.userKeyGuard) return;
    mesh.userKeyGuard = true;
    const hear = mesh.hear.one;
    mesh.hear.one = function (this: any, msg: any, ...rest: any[]) {
      const allowed = withoutForeignKeys(msg, registry);
      if (allowed) return hear.call(this, allowed, ...rest);
    };
  });
}
