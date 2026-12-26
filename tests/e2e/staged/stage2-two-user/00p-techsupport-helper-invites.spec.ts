import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { ensureWindowFitsViewport } from '../../helpers/browser-window';
import { afterLoad, afterNav, headless } from '../../helpers/timing';
import { webBaseURL } from '../../helpers/ports';
import { attachE2eBrowserTabLabel } from '../../helpers/e2e-tab-title';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { expectCurrentUserIsTechSupportRoot } from '../../helpers/techsupport-contract';
import { TECHSUPPORT_ROOT_USER_ID } from '../../../../src/shared/techsupport';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { loadRealTechSupportPair } from '../../helpers/techsupport-real-pair';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';

// Same real-key handling as 00m: skips entirely without TECHSUPPORT_KEY_FILE in .env.local.
const REAL_PAIR = loadRealTechSupportPair();
const DEV_PAIR = REAL_PAIR as NonNullable<typeof REAL_PAIR>;

async function bootstrapTechSupportMode(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 720, height: 960 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', (m) => console.log('[TechSupport]:', m.text()));
  await injectIdbClear(page);
  await context.addInitScript(
    ({ userId, keypairStorageKey, pairJson }) => {
      window.localStorage.setItem('iinpublic_user_id', userId);
      window.localStorage.setItem(keypairStorageKey, pairJson);
    },
    { userId: TECHSUPPORT_ROOT_USER_ID, keypairStorageKey: 'iinpublic_techsupport_keypair_v1', pairJson: JSON.stringify(DEV_PAIR) },
  );
  await gotoWebApp(page, webBaseURL());
  await ensureWindowFitsViewport(page, 720, 960);
  await afterLoad();
  attachE2eBrowserTabLabel(page, 'TechSupport');
  return { context, page };
}

async function currentUserId(page: Page): Promise<string> {
  return page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
}

async function openDelegatePage(page: Page): Promise<void> {
  await page.click('.nav-btn[data-view="me"]');
  await afterNav();
  await page.click('.nav-btn[data-view="settings"]');
  await afterNav();
  await openSettingsSection(page, SETTINGS_SECTION.supportDelegate);
}

/** `from` sends `to` an invitation by user id; `to` accepts; the request then waits for `from`. */
async function inviteAndAccept(from: Page, to: Page, name: string): Promise<string> {
  const userId = await currentUserId(to);
  await from.click('#support-delegate-invite-user-btn');
  await from.fill('[data-testid="support-delegate-targeted-userid"]', userId);
  await from.click('[data-testid="support-delegate-targeted-lookup"]');
  const status = from.locator('[data-testid="support-delegate-targeted-status"]');
  await expect(status).toContainText(name, { timeout: 10_000 });
  await from.click('[data-testid="support-delegate-targeted-send"]');
  await expect(status).toContainText('Invite sent', { timeout: 10_000 });
  await from.click('#support-delegate-targeted-cancel');
  await openDelegatePage(to);
  await to.locator('[data-testid="support-delegate-targeted-accept"]').click({ timeout: 60_000 });
  await expect(from.locator('.support-delegate-pending-item', { hasText: userId })).toBeVisible({ timeout: 60_000 });
  return userId;
}

test.describe('TechSupport: the first helper may invite helpers of their own (UI-35 b)', () => {
  test.skip(!REAL_PAIR, 'Set TECHSUPPORT_KEY_FILE in .env.local to run this TechSupport-mode spec.');

  let browser: Browser;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browser = await chromium.launch({
      headless,
      args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=0,0', '--window-size=960,1300', '--force-device-scale-factor=1'],
    });
  });

  test.afterAll(async () => {
    await browser?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('Dana gets the right, invites Bob, Amy is answered by Bob; without the right Bob is out', async () => {
    test.setTimeout(300_000);
    const { page: dana } = await bootstrapUser(browser, 'Dana Delegate', 'Dana');
    const { page: bob } = await bootstrapUser(browser, 'Bob Helper', 'Bob');
    const { page: root } = await bootstrapTechSupportMode(browser);
    await expectCurrentUserIsTechSupportRoot(root);
    await root.click('.nav-btn[data-view="me"]');
    await afterNav();
    await root.click('.nav-btn[data-view="settings"]');
    await afterNav();

    // 1. The key's holder approves Dana, with the right to invite.
    const danaId = await inviteAndAccept(root, dana, 'Dana');
    const waiting = root.locator('.support-delegate-pending-item', { hasText: danaId });
    await waiting.locator('[data-testid="support-delegate-pending-label"]').fill('Dana');
    await waiting.locator('[data-testid="support-delegate-pending-may-invite"]').check();
    await waiting.locator('[data-testid="support-delegate-approve-btn"]').click();
    const danaRow = root.locator(`.support-delegate-item[data-delegate-userid="${danaId}"]`);
    await expect(danaRow.locator('[data-testid="support-delegate-may-invite"]')).toBeChecked({ timeout: 15_000 });

    // 2. Dana finds the window in Settings and invites Bob without any help of the key.
    await openDelegatePage(dana);
    await expect(dana.locator('#support-delegate-invite-user-btn')).toBeVisible({ timeout: 30_000 });
    const bobId = await inviteAndAccept(dana, bob, 'Bob');
    const asked = dana.locator('.support-delegate-pending-item', { hasText: bobId });
    await expect(asked.locator('[data-testid="support-delegate-pending-may-invite"]')).toHaveCount(0);
    await asked.locator('[data-testid="support-delegate-pending-label"]').fill('Bob');
    await asked.locator('[data-testid="support-delegate-approve-btn"]').click();
    await expect(dana.locator('.support-delegate-item')).toHaveCount(1, { timeout: 15_000 });
    await expect(root.locator('.support-delegate-item', { hasText: 'invited by Dana' })).toContainText('Active', { timeout: 30_000 });

    // 3. Bob may answer, not invite.
    await openDelegatePage(bob);
    const optIn = bob.locator('#support-delegate-optin-toggle');
    await expect(optIn).toBeVisible({ timeout: 30_000 });
    await expect(bob.locator('#support-delegate-invite-user-btn')).toHaveCount(0);
    await optIn.check();
    await expect(bob.locator('#support-inbox-section')).toBeVisible({ timeout: 10_000 });

    // 4. Amy asks; Bob's answer reaches her as TechSupport's.
    const { page: amy } = await bootstrapUser(browser, 'Amy Asker', 'Amy');
    await amy.click('.nav-btn[data-view="contacts"]');
    await amy.locator(`.contact-item[data-support-contact="true"][data-contact-user-id="${TECHSUPPORT_ROOT_USER_ID}"] .contact-item-name`).click();
    await amy.locator('[data-testid="dm-thread-entry"]').click();
    await expect(amy.locator('#conversation-messages')).toContainText('Welcome to IinPublic', { timeout: 15_000 });
    const question = `Why does my flux coupler hum at ${Date.now()}?`;
    await amy.fill('#conversation-message-input', question);
    await amy.click('#send-conversation-message');
    const inInbox = bob.locator('.support-inbox-item').filter({ hasText: question.slice(0, 24) });
    await expect(inInbox).toBeVisible({ timeout: 30_000 });
    await inInbox.locator('.support-inbox-answer-input').fill('Tighten the coupler by a quarter turn.');
    await inInbox.locator('.support-inbox-answer-btn').click();
    await expect(amy.locator('#conversation-messages')).toContainText('Tighten the coupler by a quarter turn.', { timeout: 30_000 });

    // 5. The key's holder takes the right back: Dana still answers, but invites nobody, and Bob is out.
    await danaRow.locator('[data-testid="support-delegate-may-invite"]').uncheck();
    await expect(root.locator('.support-delegate-item', { hasText: 'invited by Dana' })).toContainText('Ended with', { timeout: 30_000 });
    await expect(dana.locator('#support-delegate-invite-user-btn')).toHaveCount(0, { timeout: 45_000 });
    await expect(dana.locator('#support-delegate-optin-toggle')).toHaveCount(1);
    await expect(bob.locator('#support-delegate-invite-code-input')).toHaveCount(1, { timeout: 45_000 });
    await expect(bob.locator('#support-inbox-section')).toHaveCount(0);
  });
});
