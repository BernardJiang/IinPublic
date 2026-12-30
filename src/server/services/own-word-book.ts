/**
 * Whose word counts (src/shared/own-word.ts): one signed with the keys of the user ID it speaks for, and of those the
 * newest. Words without a signature count only while that person's app has never signed, which is how apps before
 * 1.0.519 go on working until they are updated (`UserKeyRegistry.mustSign`).
 */
import { ownWordTime, readOwnWord, type OwnWordKind } from '../../shared/own-word';
import type { UserKeys } from '../../shared/user-key-id';
import type { UserKeyRegistry } from './user-key-registry';

/** A record that gives a user ID keys which are not its own (user-key-registry.ts). */
export class ForeignUserKeysError extends Error {
  readonly status = 409;
  constructor() { super('These keys do not belong to this user ID'); }
}

/** Somebody speaks for a person whose app signs what it says, without a signature that holds. */
export class UnsignedOwnWordError extends Error {
  readonly status = 401;
  constructor() { super('Only the owner of this user ID can say this'); }
}

/** There is a newer word already. `newest`: when that was signed. */
export class OlderOwnWordError extends Error {
  readonly status = 409;
  constructor(readonly newest: number) { super('There is a newer word already'); }
}

export class OwnWordBook {
  /** When the newest word was signed, for each person and what it is about. */
  private readonly newest = new Map<string, number>();

  constructor(private readonly keys: Pick<UserKeyRegistry, 'accepts' | 'mustSign' | 'nowSigns'>) {}

  /** Throws unless this person may still be spoken for without a signature. */
  assertUnsignedAllowed(userId: string): void {
    if (this.hasSigned(userId)) throw new UnsignedOwnWordError();
  }

  hasSigned(userId: string): boolean {
    return this.keys.mustSign(userId) || this.newest.has(this.key('record', userId, ''));
  }

  /** Is this word, or a newer one, known already? The shared graph brings the same one many times. */
  knows(kind: OwnWordKind, userId: string, word: unknown, about = ''): boolean {
    const at = ownWordTime(word);
    return at !== null && at <= (this.newest.get(this.key(kind, userId, about)) ?? -Infinity);
  }

  /** What was said; throws when it does not count. `about`: the other person, as the word names them. */
  async take<T extends object>(
    kind: OwnWordKind, userId: string, word: unknown, about = '', from: 'app' | 'graph' = 'app',
  ): Promise<{ content: T; keys: UserKeys }> {
    const key = this.key(kind, userId, about);
    this.assertNotOlder(key, ownWordTime(word));
    const said = await readOwnWord<T>(kind, userId, word);
    if (!said || ((said.content as { about?: unknown }).about ?? '') !== about) throw new UnsignedOwnWordError();
    if (!this.keys.accepts(userId, said.keys, from)) throw new ForeignUserKeysError();
    // A newer word may have come in during the check.
    this.assertNotOlder(key, said.at);
    this.keys.nowSigns(userId);
    this.newest.set(key, said.at);
    return said;
  }

  private assertNotOlder(key: string, at: number | null): void {
    const newest = this.newest.get(key);
    if (at !== null && newest !== undefined && at < newest) throw new OlderOwnWordError(newest);
  }

  private key(kind: OwnWordKind, userId: string, about: string): string {
    return `${kind}\n${userId}\n${about}`;
  }

  resetForTesting(): void { this.newest.clear(); }
}
