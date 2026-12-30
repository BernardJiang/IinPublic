/**
 * Whether a request may look into a mailbox (src/shared/mailbox-look.ts). On the hub: a look signed with the user's
 * keys may; an unsigned one only while that user's app has never signed, which is how apps before 1.0.516 go on
 * working until they are updated. On a phone's own node: only who has the app's secret, since the node signs for them.
 */
import type { Request } from 'express';
import { MAILBOX_LOOK_HEADER, MAILBOX_LOOK_MAX_SKEW_MS, readMailboxLook } from '../../shared/mailbox-look';
import type { UserKeyRegistry } from './user-key-registry';

export type MailboxLookAnswer = 'owner' | 'unsigned' | 'refused';
export type MailboxLookGate = (req: Request, recipientId: string) => Promise<MailboxLookAnswer>;

const MAX_KEPT = 10_000;

export function hubMailboxLookGate(
  keys: Pick<UserKeyRegistry, 'accepts' | 'mustSign' | 'nowSigns'>,
  now: () => number = Date.now,
): MailboxLookGate {
  /** Signatures checked already: an app sends the same one for some minutes. */
  const checked = new Map<string, number>();
  return async (req, recipientId) => {
    const header = req.get(MAILBOX_LOOK_HEADER);
    if (header) {
      const key = `${recipientId}\n${header}`;
      if ((checked.get(key) ?? 0) > now()) return 'owner';
      const look = await readMailboxLook(header, recipientId, now());
      if (look.ok && keys.accepts(recipientId, look)) {
        keys.nowSigns(recipientId);
        if (checked.size >= MAX_KEPT) checked.delete(checked.keys().next().value as string);
        checked.set(key, now() + MAILBOX_LOOK_MAX_SKEW_MS / 2);
        return 'owner';
      }
      // Most of all a clock that is off: refused, so that the app learns the hub's time and signs again.
      if (!look.ok) return 'refused';
    }
    return keys.mustSign(recipientId) ? 'refused' : 'unsigned';
  };
}

/** `token`: the app's secret for its own node; without one (a development node) nobody has to show it. */
export function nodeMailboxLookGate(token: string): MailboxLookGate {
  return async (req) => {
    if (token.length < 32) return 'unsigned';
    return req.get('authorization') === `Bearer ${token}` ? 'owner' : 'refused';
  };
}
