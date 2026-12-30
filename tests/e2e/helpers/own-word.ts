import { expect, type Page } from '@playwright/test';
import { signOwnWord, type BlockWord, type OwnWordPair } from '../../../src/shared/own-word';

/** What a person's app says about them to the hub (src/shared/own-word.ts), said by a test for the user of `page`. */
const userOf = (page: Page): Promise<{ user: Record<string, unknown> & { id: string }; pair: OwnWordPair }> => page.evaluate(() => {
  const app = (window as any).__iinpublic_app.getApp();
  const { pub, priv, epub } = app.gunService.getStoredPair();
  return { user: JSON.parse(JSON.stringify(app.currentUser)), pair: { pub, priv, epub } };
});

/** The user's public record, as their app has it now. */
export async function sayRecord(page: Page, hub: string): Promise<void> {
  const { user, pair } = await userOf(page);
  const { knownPeople: _contacts, blockedUserIds: _blocks, talkFilters: _filters, ...record } = user;
  const answer = await fetch(`${hub}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: user.id, signed: await signOwnWord('record', user.id, record, pair) }),
    signal: AbortSignal.timeout(5_000),
  });
  expect(answer.ok, `the hub took the record of ${String(user.stageName)}: ${answer.status}`).toBe(true);
}

/** The user blocks somebody, or lifts the block, at the hub only. */
export async function sayBlock(page: Page, hub: string, targetId: string, blocked: boolean): Promise<void> {
  const { user, pair } = await userOf(page);
  const blocks = `${hub}/api/users/${encodeURIComponent(user.id)}/blocks`;
  const signed = await signOwnWord('block', user.id, { about: targetId, blocked } satisfies BlockWord, pair);
  const answer = await fetch(blocked ? blocks : `${blocks}/${encodeURIComponent(targetId)}`, {
    method: blocked ? 'POST' : 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetId, signed }),
  });
  expect(answer.ok, `the hub took the ${blocked ? 'block' : 'end of the block'}: ${answer.status}`).toBe(true);
}

/** The record in a request to `/api/users`: signed, or the plain fields of an app before 1.0.519. */
export function recordIn<T = Record<string, unknown>>(body: unknown): T {
  const { signed } = body as { signed?: string };
  return (signed ? JSON.parse((JSON.parse(signed) as { content: string }).content) : body) as T;
}
