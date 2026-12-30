/**
 * Which keys belong to a user ID. An ID made since 1.0.516 is computed from its owner's two public keys, so everybody
 * can check a record without asking or trusting anyone. It keeps the shape of a UUID, of the version (8) that is meant
 * for such uses. Older IDs are random (version 4) and prove nothing: for those the first keys seen stay
 * (`user-key-registry.ts` on the server, `peer-key-book.ts` in the app).
 */
import { portableSha256Hex } from './portable-sha256';

export type UserKeys = { pub: string; epub: string };

export function userIdForKeys({ pub, epub }: UserKeys): string {
  const hex = portableSha256Hex(`iinpublic-user-id-v1\n${pub}\n${epub}`);
  const variant = '89ab'[parseInt(hex[16]!, 16) & 3]!;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Was this ID computed from keys? */
export function isKeyedUserId(userId: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(userId);
}

/** True or false where the ID itself decides; null for an older ID. */
export function userIdProvesKeys(userId: string, keys: UserKeys): boolean | null {
  return isKeyedUserId(userId) ? userIdForKeys(keys) === userId : null;
}
