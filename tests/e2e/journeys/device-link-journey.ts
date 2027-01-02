/**
 * J-LINK-01 and J-ERASE-01 — two devices of one person link, hand the history over before one is
 * erased, and an unlink made while the other device is away reaches it when it is back
 * (spec §11.2/§11.3; OPEN-121 follow-on, 2026-11-29).
 *
 * Written once against TestActor. phone-path/23 runs it with both devices on phone nodes (the
 * link, the encrypted archive and its signed acknowledgement all go through the phones' nodes and
 * the hub relay); the web route keeps stage2/73 (link, replay, unlink) and stage2/74 (handoff).
 *
 *   linkDevices          A shows a one-time code, B enters it, A approves; both show "Linked".
 *   handoffBeforeErase   A: Erase → "Save to ⟨device⟩ first"; B imports the archive; only then
 *                        does A's Done enable (§11.3: erase waits for the receiver's signed ack).
 *   unlinkWhileAway      B goes away; A unlinks; B comes back and shows "Removed" by itself.
 *   eraseRetiredDevice   B erases: the next start has a new identity.
 */
import { expect, type Page } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { backToSettingsMenu } from '../helpers/settings-nav';

const app = (page: Page) => page.evaluate(() => Boolean((window as any).__iinpublic_app?.getApp?.()));

export async function openIdentityDevices(page: Page): Promise<void> {
  await page.locator('.nav-btn[data-view="settings"]').evaluate((element) => (element as HTMLElement).click());
  await backToSettingsMenu(page);
  await page.locator('[data-testid="settings-linked-devices-btn"]').click();
  await expect(page.locator('[data-testid="linked-devices-page"]')).toBeVisible();
}

function devicePub(page: Page): Promise<string> {
  return page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.gunService?.getStoredPair?.()?.pub
    || (window as any).__iinpublic_app?.getApp?.()?.currentUser?.pub || ''));
}

export async function linkDevices(a: TestActor, b: TestActor, options: { timeoutMs?: number } = {}): Promise<void> {
  const timeout = options.timeoutMs ?? 20_000;
  expect(await app(a.page) && await app(b.page), 'both apps are up').toBe(true);
  await openIdentityDevices(a.page);
  await openIdentityDevices(b.page);

  await a.page.locator('[data-testid="link-a-device-btn"]').click();
  await a.page.locator('[data-testid="confirm-generate-link-code"]').click();
  const code = (await a.page.locator('[data-testid="link-device-code"]').textContent()) || '';
  expect(code, `${a.id} showed no link code`).not.toBe('');

  await b.page.locator('[data-testid="enter-link-code-btn"]').click();
  await b.page.locator('[data-testid="enter-link-code-input"]').fill(code);
  await b.page.locator('[data-testid="enter-link-code-submit"]').click();
  await expect(b.page.locator('[data-testid="linked-device-row"]')).toContainText('Waiting for approval', { timeout });

  // A looks for B's signed request (it may need a few looks while it travels) and approves it.
  const check = a.page.locator('[data-testid="link-device-check-request"]');
  const approve = a.page.locator('[data-testid="approve-link-request"]');
  await expect.poll(async () => {
    if (await approve.isVisible().catch(() => false)) return true;
    if (await check.isEnabled().catch(() => false)) await check.click();
    return approve.isVisible().catch(() => false);
  }, { timeout: timeout * 3, intervals: [1_000, 2_000, 3_000], message: `${a.id} never saw ${b.id}'s link request` }).toBe(true);
  await approve.click();
  await expect(a.page.locator('[data-testid="linked-device-row"]')).toContainText('Linked', { timeout });

  // B verifies both signatures on its own before its row says Linked.
  await expect.poll(async () => {
    await b.page.locator('[data-testid="refresh-linked-devices"]').click();
    return (await b.page.locator('[data-testid="linked-device-row"]').textContent()) || '';
  }, { timeout: timeout * 3, intervals: [1_000, 2_000], message: `${b.id} never showed the link` }).toContain('Linked');

  await a.page.locator('[data-testid="linked-devices-close"]').click();
  await b.page.locator('[data-testid="linked-devices-close"]').click();
}

/** A hands its history to B through Sync-before-erase; erase becomes possible only after B's ack. */
export async function handoffBeforeErase(a: TestActor, b: TestActor, options: { arrivalTimeoutMs?: number } = {}): Promise<void> {
  const arrival = options.arrivalTimeoutMs ?? 45_000;
  // One Talk on A that the archive must carry to B (read through the core view, both routes).
  const markerId = `handoff-marker-${Date.now()}`;
  const markerTitle = `Selling a bike (handoff marker ${markerId})`;
  await a.page.evaluate(({ id, title }) => {
    (window as any).__iinpublic_collection_edit('myTalks', { set: { [id]: { title } } });
  }, { id: markerId, title: markerTitle });
  await expect.poll(() => a.page.evaluate((id) => Boolean(((window as any).__iinpublic_collection?.('myTalks') ?? {})[id]), markerId)).toBe(true);

  await a.page.locator('.nav-btn[data-view="settings"]').evaluate((element) => (element as HTMLElement).click());
  await backToSettingsMenu(a.page);
  await a.page.locator('[data-testid="settings-erase-device-btn"]').click();
  await expect(a.page.locator('[data-testid="erase-device-modal"]')).toBeVisible();
  await a.page.locator('[data-testid="erase-sync-first-btn"]').click();
  await expect(a.page.locator('[data-testid="erase-sync-progress-modal"]')).toBeVisible();
  await expect(a.page.locator('.erase-sync-status[data-status="done"]')).toHaveCount(6, { timeout: 15_000 });
  // Not yet: B has not acknowledged anything.
  await expect(a.page.locator('[data-testid="erase-sync-done"]')).toBeDisabled();

  const senderPub = await devicePub(a.page);
  await expect.poll(() => b.page.evaluate(async (fromPub) => {
    const live = (window as any).__iinpublic_app?.getApp?.();
    return Boolean(await live?.deviceHandoffService?.readIncomingHandoff?.(fromPub));
  }, senderPub), { timeout: arrival, intervals: [500, 1_000, 2_000], message: `the archive never reached ${b.id}` }).toBe(true);

  await openIdentityDevices(b.page);
  await expect(b.page.locator('[data-testid="incoming-handoff-card"]')).toBeVisible();
  await b.page.locator('[data-testid="import-handoff-btn"]').click();
  await expect(b.page.locator('[data-testid="incoming-handoff-card"]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => b.page.evaluate((id) => String(((window as any).__iinpublic_collection?.('myTalks') ?? {})[id]?.title || ''), markerId),
    { timeout: 15_000, message: `${b.id} does not have A's Talk after the import` }).toBe(markerTitle);
  await b.page.locator('[data-testid="linked-devices-close"]').click();

  await expect(a.page.locator('[data-testid="erase-sync-done"]')).toBeEnabled({ timeout: 45_000 });
  await a.page.locator('[data-testid="erase-sync-done"]').click();
  await expect(a.page.locator('[data-testid="erase-device-btn"]')).toBeDisabled();
  await a.page.getByTestId('erase-choice-all').check();
  await a.page.fill('[data-testid="erase-confirm-input"]', 'ERASE');
  await expect(a.page.locator('[data-testid="erase-device-btn"]')).toBeEnabled();
  // A keeps its data in this journey: close the dialog without erasing.
  await a.page.fill('[data-testid="erase-confirm-input"]', '');
  await a.page.locator('#erase-cancel-btn').click();
  await expect(a.page.locator('[data-testid="erase-device-modal"]')).toHaveCount(0);
}

/**
 * B goes away (`away`), A unlinks it, B comes back (`back` returns B's page) and converges to
 * "Removed" from A's signed revocation alone.
 */
export async function unlinkWhileAway(
  a: TestActor,
  b: TestActor,
  hooks: { away: () => Promise<void>; back: () => Promise<Page> },
): Promise<Page> {
  await hooks.away();
  await openIdentityDevices(a.page);
  await a.page.locator('[data-testid="linked-device-unlink-btn"]').click();
  await a.page.locator('[data-testid="unlink-confirm-btn"]').click();
  // The tap answers at once (pending); "Removed" once the signed revocation is published, which
  // takes a while through a slow hub.
  await expect(a.page.locator('[data-testid="unlink-confirm-btn"]')).toHaveCount(0, { timeout: 3_000 });
  await expect(a.page.locator('[data-testid="linked-device-row"]')).toContainText('Removed', { timeout: 60_000 });
  await expect(a.page.locator('[data-testid="linked-device-unlink-btn"]')).toHaveCount(0);

  const page = await hooks.back();
  await openIdentityDevices(page);
  await expect.poll(async () => {
    const refresh = page.locator('[data-testid="refresh-linked-devices"]');
    if (await refresh.isVisible().catch(() => false)) await refresh.click();
    return (await page.locator('[data-testid="linked-device-row"]').textContent()) || '';
  }, { timeout: 60_000, intervals: [1_000, 2_000, 3_000], message: `${b.id} never learned it was unlinked` }).toContain('Removed');
  return page;
}

/** Erase a device that has no live link (a Removed row is not a sync target): next start is a new identity. */
export async function eraseRetiredDevice(page: Page, server?: string): Promise<{ before: string; after: string }> {
  const before = await devicePub(page);
  expect(before).not.toBe('');
  // What the server shows of the old person goes as well (BUG-65).
  const old = await page.evaluate(async () => {
    const app = (window as any).__iinpublic_app.getApp();
    await app.userService.updateProfileFoundation(app.currentUser.id, {
      languages: ['en'], interests: [], profile: [{ id: 'p1', question: 'Hobby', answer: 'Watching herons', isPublic: true }],
    }, app.currentUser);
    return app.currentUser.id as string;
  });
  const shown = async () => (await fetch(`${server}/api/users/${old}`)).text();
  if (server) await expect.poll(shown, { timeout: 30_000 }).toContain('Watching herons');
  const myTalkIds = (): Promise<string[]> => page.evaluate(() => Object.keys(((window as any).__iinpublic_collection?.('myTalks') ?? {})));
  const oldTalks = await myTalkIds();
  const close = page.locator('[data-testid="linked-devices-close"]');
  if (await close.isVisible().catch(() => false)) {
    await close.click();
    await backToSettingsMenu(page);
  }
  await backToSettingsMenu(page);
  await page.locator('[data-testid="settings-erase-device-btn"]').click();
  await expect(page.locator('[data-testid="erase-device-modal"]')).toContainText('No linked device is online');
  await page.getByTestId('erase-choice-all').check();
  await page.locator('[data-testid="erase-confirm-input"]').fill('ERASE');
  // Wait for the reload the erase ends with: `waitForLoadState` alone returns at once on the page
  // that is still loaded, and read the old identity before the reload (phone-path/23, 2026-11-29).
  const reloaded = page.waitForEvent('load', { timeout: 60_000 });
  await page.locator('[data-testid="erase-device-btn"]').click();
  await reloaded;
  await expect.poll(() => devicePub(page).catch(() => ''), { timeout: 60_000, message: 'no identity after the erase' }).not.toBe('');
  const after = await devicePub(page);
  expect(after, 'the erased device kept its old identity').not.toBe(before);
  // Nothing of the old person is left on the device: on a phone the core's store is the node's
  // disk, not the WebView's storage the erase clears (2026-12-03).
  await page.waitForTimeout(3_000);
  const left = (await myTalkIds()).filter((id) => oldTalks.includes(id));
  expect(left, 'the erased device still lists the old person\'s Talks').toEqual([]);
  if (server) expect(await shown(), 'the server still shows the erased answers').not.toContain('Watching herons');
  return { before, after };
}
