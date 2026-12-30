/**
 * The same rules for what arrives through the shared graph, where anybody can write. `users/<id>` may not give an ID
 * other keys (UserKeyRegistry). What is kept about a person whose app signs (`mustSign`) comes only out of their signed
 * record (src/shared/own-word.ts): that is taken out here and handed on to be checked, the rest is dropped. What the
 * server counts or decides itself, it takes from nobody. Everything else in the message passes, and is relayed, as it came.
 */
import type { UserKeyRegistry } from './user-key-registry';

/* eslint-disable @typescript-eslint/no-explicit-any */

const USER_RECORD = /^users\/([^/]+)$/;
const ABOUT_A_PERSON = /^(?:users|user-public-profile|user-talk-filters|user-tags|user-tags-delta)\/([^/]+)/;
const SERVER_ONLY = /^(?:block-pairs|reputation-friend-marks|reputation-person-marks|user-age-verification)(?:\/|$)/;

type Registry = Pick<UserKeyRegistry, 'accepts' | 'mustSign'>;
/** Takes a person's signed record from the graph; it checks the signature itself. */
export type SignedRecordTaker = (userId: string, signed: string) => void;

/** The message without what its sender may not say; null when nothing is left of it. */
export function withoutForeignWords(msg: any, registry: Registry, takeRecord?: SignedRecordTaker): any | null {
  if (!msg?.put || typeof msg.put !== 'object') return msg;
  const put: Record<string, any> = { ...msg.put };
  let changed = false;
  for (const [soul, node] of Object.entries<any>(msg.put)) {
    const person = ABOUT_A_PERSON.exec(soul)?.[1];
    const id = USER_RECORD.exec(soul)?.[1];
    if (id && typeof node?.signed === 'string') takeRecord?.(id, node.signed);
    if (SERVER_ONLY.test(soul) || (person && registry.mustSign(person))) {
      changed = true;
      delete put[soul];
      continue;
    }
    if (!id || !node || typeof node !== 'object' || (!('pub' in node) && !('epub' in node))) continue;
    if (registry.accepts(id, { pub: node.pub, epub: node.epub }, 'graph')) continue;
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
export function installUserKeyGuard(Gun: any, registry: Registry, takeRecord?: SignedRecordTaker): void {
  Gun.on('create', function (this: any, root: any) {
    this.to.next(root);
    const mesh = root.opt?.mesh;
    if (typeof mesh?.hear?.one !== 'function' || mesh.userKeyGuard) return;
    mesh.userKeyGuard = true;
    const hear = mesh.hear.one;
    mesh.hear.one = function (this: any, msg: any, ...rest: any[]) {
      const allowed = withoutForeignWords(msg, registry, takeRecord);
      if (allowed) return hear.call(this, allowed, ...rest);
    };
  });
}
