import { buildTalkIdentityKey } from '../../shared/cid';

const keys = new WeakMap<object, string>();

/** A Talk's content id, worked out once per object: lists ask for it on every draw. '' without questions. */
export function talkContentKey(talk: any): string {
  if (!talk || !Array.isArray(talk.questions) || talk.questions.length === 0) return '';
  let key = keys.get(talk);
  if (key === undefined) {
    try { key = buildTalkIdentityKey(talk); } catch { key = ''; }
    keys.set(talk, key);
  }
  return key;
}
