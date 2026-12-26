/**
 * Moving to another install with a backup file (BUG-8): a website install and a Google Play install
 * have different signers, so changing over means an uninstall. Alice's data and identity go through the
 * file; to Bob, whom nobody told, she stays the same person, and what they exchange goes on. The second
 * test restores a file older than what Bob already has from her. The phone's shell (file picker, key
 * store, restart) is a stand-in here; the real one is Android's `DeviceBackup.kt`.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { matchIntoConversation, reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, PHONE_NODE_CORE_TOKEN, resetPhonePath, specDataDir, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/* eslint-disable @typescript-eslint/no-explicit-any */
const PASSWORD = 'a password for the file';
const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

/** One install of the app: its node, its data folder and what the phone's key store holds. */
class Install {
  node!: SpecPhoneNode;
  user!: JourneyUser;
  private pair: string | null = null;
  private restarts = 0;
  constructor(private readonly browser: Browser, readonly dataDir: string, private readonly port: number, private readonly file: string) {}

  async open(query: Record<string, string> = { skip_tour: '1' }): Promise<Page> {
    this.node = await startPhoneNode(this.port, PHONE_PATH_PORTS.hub, this.dataDir);
    const context = this.user?.context ?? await this.browser.newContext({
      viewport: { width: 480, height: 900 }, geolocation: { latitude: 32.7157, longitude: -117.1611, accuracy: 10 }, permissions: ['geolocation'],
    });
    if (!this.user) {
      await context.exposeFunction('__keepPair', (pair: string | null) => { this.pair = pair; });
      await context.exposeFunction('__restartApp', () => { this.restarts += 1; });
      await context.exposeFunction('__saveBackup', async (request: string) => {
        const answer = await fetch(`${this.node.url}/api/device-backup`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${PHONE_NODE_CORE_TOKEN}` }, body: request,
        });
        if (!answer.ok) return { error: ((await answer.json()) as { code: string }).code };
        fs.writeFileSync(this.file, Buffer.from(await answer.arrayBuffer()));
        return { saved: true };
      });
    }
    await context.addInitScript((stored) => {
      let pair = stored;
      const page = window as any;
      const answer = (detail: unknown) => window.dispatchEvent(new CustomEvent('iinpublic-backup', { detail }));
      page.IinPublicCustody = {
        describe: () => JSON.stringify({ version: 1, provider: 'android-keystore', hardwareBacked: null, available: true }),
        read: () => JSON.stringify({ pair: pair ? JSON.parse(pair) : null }),
        write: (json: string) => { pair = json; page.__keepPair(json); return '{"ok":true}'; },
        remove: () => { pair = null; page.__keepPair(null); return '{"ok":true}'; },
      };
      page.IinPublicBackup = {
        choose: () => setTimeout(() => answer({ chosen: true }), 0),
        save: (request: string) => { void page.__saveBackup(request).then(answer); },
        restart: () => page.__restartApp(),
      };
    }, this.pair);
    this.user = await openUser(this.browser, 'Alice', 'phoneA', { baseUrl: this.node.url, context, extraQuery: query });
    return this.user.page;
  }

  /** The app asked its shell to end the process and open it again. */
  asksToRestart(times: number): Promise<void> { return expect.poll(() => this.restarts, { timeout: 60_000 }).toBe(times); }

  /** The app's process ends: page and node together. */
  async end(): Promise<void> {
    await this.user?.page.close().catch(() => undefined);
    await this.node?.kill();
  }
  async restart(query: Record<string, string>): Promise<Page> { await this.end(); return this.open(query); }
}

const inSettings = async (page: Page, row: string) => {
  await page.locator('.nav-btn[data-view="settings"]').click();
  await page.locator(row).click();
};
async function save(page: Page, then: 'device-backup-move' | 'device-backup-stay'): Promise<void> {
  await inSettings(page, '#settings-save-backup-btn');
  await page.getByTestId('device-backup-password').fill(PASSWORD);
  await page.getByTestId('device-backup-password-again').fill(PASSWORD);
  await page.getByTestId('device-backup-submit').click();
  await expect(page.getByTestId('device-backup-move'), await page.getByTestId('device-backup-status').textContent() ?? '').toBeVisible({ timeout: 60_000 });
  await page.getByTestId(then).click();
}
/** A new install: someone new, until the file is opened. Returns the page after the app started again. */
async function restore(install: Install, file: string): Promise<Page> {
  // The restore button is on the first page of the introduction, which test builds show only on request.
  const page = await install.open({ e2e_walkthrough: '1' });
  const newcomer = await userId(page);
  await page.getByTestId('walkthrough-restore-btn').click();
  await page.getByTestId('device-backup-file').setInputFiles(file);
  await page.getByTestId('device-backup-password').fill('not the password');
  await page.getByTestId('device-backup-submit').click();
  await expect(page.getByTestId('device-backup-status')).toHaveText('This password does not open the file.', { timeout: 30_000 });
  await page.getByTestId('device-backup-password').fill(PASSWORD);
  await page.getByTestId('device-backup-submit').click();
  await install.asksToRestart(1);
  const at = (JSON.parse(fs.readFileSync(path.join(install.dataDir, 'restore-ready', 'complete.json'), 'utf8')) as { at: number }).at;
  const after = await install.restart({ restored_at: String(at), skip_tour: '1' });
  expect(await userId(after)).not.toBe(newcomer);
  return after;
}
const makeTalk = (page: Page, title: string) => page.evaluate((text) => {
  (window as any).__iinpublic_app.getApp().uiManager.emit('createTalk', {
    title: text, type: 'flow', language: 'en', isAdult: false, tags: [], selfAnswers: [], isPublic: true, sendToChatroom: true,
    questions: [{ id: 'q_1', text, answers: [
      { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
    ] }],
  });
}, title);
const lists = (page: Page, title: string) => expect.poll(() => page.evaluate(async (text) => {
  const rows = (await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? [];
  return rows.filter((row: any) => String(row?.title ?? '') === text).length;
}, title), { timeout: 120_000, message: `"${title}" listed once` }).toBe(1);
const say = async (page: Page, text: string) => {
  await page.locator('#conversation-message-input').fill(text);
  await page.locator('#send-conversation-message').click();
};
const shows = (page: Page, text: string) => expect(page.locator('#conversation-messages').getByText(text, { exact: true })).toHaveCount(1, { timeout: 90_000 });

test.describe('Moving to another install with a backup file', () => {
  let bob: JourneyUser | undefined;
  let installs: Install[] = [];
  let file = '';

  test.beforeEach(async ({ request, browser }) => {
    await resetPhonePath(request);
    const dirs = [specDataDir('move-old', PHONE_PATH_SPEC_PORTS.movingPhone), specDataDir('move-new', PHONE_PATH_SPEC_PORTS.movingPhone)];
    file = path.join(specDataDir('move-file', PHONE_PATH_SPEC_PORTS.movingPhone), 'mine.iinpublic');
    installs = dirs.map((dir) => new Install(browser, dir, PHONE_PATH_SPEC_PORTS.movingPhone, file));
  });
  test.afterEach(async () => {
    await closeUsers(bob);
    bob = undefined;
    for (const install of installs) {
      await install.end().catch(() => undefined);
      await install.user?.context.close().catch(() => undefined);
      fs.rmSync(install.dataDir, { recursive: true, force: true });
    }
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });

  test('she stays the same person to her friend, and the chat goes on', async ({ browser }) => {
    test.setTimeout(420_000);
    const [old, fresh] = installs as [Install, Install];
    const page = await old.open();
    bob = await openUser(browser, 'Bob', 'phoneB');
    const alice = await userId(page);
    const { bobId } = await matchIntoConversation(actor(old.user), actor(bob));
    await say(page, 'before the move');
    await shows(bob.page, 'before the move');

    await save(page, 'device-backup-move');
    await expect(page.getByTestId('device-backup-steps')).toBeVisible();
    expect(fs.readFileSync(file).includes('before the move')).toBe(false);
    // Opened once more by mistake, the old copy does nothing for her.
    await old.end();
    old.node = await startPhoneNode(PHONE_PATH_SPEC_PORTS.movingPhone, PHONE_PATH_PORTS.hub, old.dataDir);
    const again = await old.user.context.newPage();
    await again.goto(`${old.node.url}/?moved=1`);
    await expect(again.getByTestId('device-backup-steps')).toBeVisible();
    expect(await again.evaluate(() => Boolean((window as any).__iinpublic_app?.getApp?.()?.currentUser))).toBe(false);
    await again.close();
    await old.node.kill();
    await say(bob.page, 'while she was moving');

    const moved = await restore(fresh, file);
    expect(await userId(moved)).toBe(alice);
    await reopenConversationFromContacts(moved, bobId);
    await shows(moved, 'before the move');
    await shows(moved, 'while she was moving');
    await say(moved, 'I am back');
    await shows(bob.page, 'I am back');
    await makeTalk(moved, 'A walk after the move?');
    await lists(bob.page, 'A walk after the move?');
  });

  test('a file older than what her friend has: both go on from there', async ({ browser }) => {
    test.setTimeout(420_000);
    const [old, fresh] = installs as [Install, Install];
    let page = await old.open();
    bob = await openUser(browser, 'Bob', 'phoneB');
    const alice = await userId(page);
    const { bobId } = await matchIntoConversation(actor(old.user), actor(bob));
    await say(page, 'before the backup');
    await shows(bob.page, 'before the backup');

    await save(page, 'device-backup-stay');
    await old.asksToRestart(1);
    page = await old.restart({ skip_tour: '1' });
    expect(await userId(page)).toBe(alice);
    for (const n of [1, 2, 3]) await makeTalk(page, `Made after the backup ${n}`);
    for (const n of [1, 2, 3]) await lists(bob.page, `Made after the backup ${n}`);
    await makeTalk(bob.page, 'Bob asks after the backup');
    await lists(page, 'Bob asks after the backup');
    // Her phone is lost; what is left is the file.
    await old.end();

    const moved = await restore(fresh, file);
    expect(await userId(moved)).toBe(alice);
    await makeTalk(moved, 'Made on the new phone');
    await lists(bob.page, 'Made on the new phone');
    await lists(moved, 'Bob asks after the backup');
    await makeTalk(bob.page, 'Bob asks the new phone');
    await lists(moved, 'Bob asks the new phone');
    await reopenConversationFromContacts(moved, bobId);
    await say(moved, 'new phone, same me');
    await shows(bob.page, 'new phone, same me');
    await say(bob.page, 'good to have you back');
    await shows(moved, 'good to have you back');
  });
});
