import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { compareVersions } from '../../../src/shared/semver-compare';
import type { TestActor } from '../helpers/test-actor';
import { matchIntoConversation, reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import { closeUsers, currentRoomId, openUser, resetPhonePath, specDataDir, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/** Apps before 1.0.505 do not say their version on the Nearby card: the current one does not talk to them. */
const FIRST_TO_TALK_TO = '1.0.505';
const tooOldToTalkTo = (repo: string): boolean =>
  compareVersions(JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version, FIRST_TO_TALK_TO) < 0;

const core = (page: Page, request: object) => page.evaluate((value) => {
  const app = (window as any).__iinpublic_app?.getApp?.();
  if (!app?.coreRequest) throw new Error('device core unavailable');
  return app.coreRequest(value);
}, request);

// No way back: Android installs no older version over a newer one, and an older one does not read the
// write journal (1.0.396).
test('v1 intents survive a host upgrade', async ({ browser, request }) => {
  const oldRepo = process.env.E2E_LEGACY_PHONE_REPO;
  const newRepo = path.resolve(__dirname, '..', '..', '..');
  test.skip(!oldRepo, 'Requires an explicitly built legacy phone repository');
  test.setTimeout(300_000);
  const oldStamp = JSON.parse(fs.readFileSync(path.join(oldRepo!, 'dist/web/build-id.json'), 'utf8'));
  const newStamp = JSON.parse(fs.readFileSync(path.join(newRepo, 'dist/web/build-id.json'), 'utf8'));
  expect(oldStamp.buildId).not.toBe(newStamp.buildId);
  test.info().annotations.push({ type: 'builds', description: `legacy ${oldStamp.buildId}; current ${newStamp.buildId}` });
  await resetPhonePath(request);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-mixed-domain-'));
  let phone: SpecPhoneNode | undefined;
  let user: JourneyUser | undefined;
  try {
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.domainRecoveryPhone, PHONE_PATH_PORTS.hub, dataDir, oldRepo!);
    user = await openUser(browser, 'Mixed', 'phoneA', { baseUrl: phone.url });
    const identity = await userId(user.page);
    expect((await core(user.page, { name: 'core.capabilities' })).features).toContain('domain-command-v1');
    await core(user.page, { name: 'domain.execute', command: {
      version: 1, commandId: 'old-intent', aggregateId: 'old-aggregate', kind: 'stage-effects',
      intents: [{ kind: 'content.fetch', cid: 'synthetic-old', sourceUserId: 'synthetic-peer' }],
    } });
    expect(await core(user.page, { name: 'domain.pending', consumerId: 'old-client', intentId: 'old-intent:0', leaseMs: 1000 })).toHaveLength(1);
    const context = user.context;
    await user.page.close();
    await phone.stop();

    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.domainRecoveryPhone, PHONE_PATH_PORTS.hub, dataDir, newRepo);
    user = await openUser(browser, 'Mixed', 'phoneA', { baseUrl: phone.url, context });
    expect(await userId(user.page)).toBe(identity);
    expect((await core(user.page, { name: 'core.capabilities' })).features).toContain('domain-diagnostics-v1');
    await expect.poll(async () => (await core(user!.page, { name: 'domain.pending', consumerId: 'new-client:1', intentId: 'old-intent:0', leaseMs: 1000 })).length,
      { timeout: 30_000 }).toBe(1);
    await core(user.page, { name: 'domain.ack', receipt: { intentId: 'old-intent:0', consumerId: 'new-client:1', outcome: 'succeeded' } });
    await core(user.page, { name: 'domain.execute', command: {
      version: 1, commandId: 'new-intent', aggregateId: 'new-aggregate', kind: 'stage-effects',
      intents: [{ kind: 'content.fetch', cid: 'synthetic-new', sourceUserId: 'synthetic-peer' }],
    } });
    expect(await core(user.page, { name: 'domain.pending', consumerId: 'new-client:2', intentId: 'new-intent:0', leaseMs: 1000 })).toHaveLength(1);
  } finally {
    await closeUsers(user);
    await phone?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('old and new phone hosts exchange Talks in both directions', async ({ browser, request }) => {
  const oldRepo = process.env.E2E_LEGACY_PHONE_REPO;
  test.skip(!oldRepo, 'Requires an explicitly built legacy phone repository');
  test.skip(tooOldToTalkTo(oldRepo!), `Apps before ${FIRST_TO_TALK_TO} are refused (phone-path/46)`);
  test.setTimeout(300_000);
  const currentRepo = path.resolve(__dirname, '..', '..', '..');
  const oldStamp = JSON.parse(fs.readFileSync(path.join(oldRepo!, 'dist/web/build-id.json'), 'utf8'));
  const newStamp = JSON.parse(fs.readFileSync(path.join(currentRepo, 'dist/web/build-id.json'), 'utf8'));
  expect(oldStamp.buildId).not.toBe(newStamp.buildId);
  await resetPhonePath(request);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-mixed-peers-'));
  let oldPhone: SpecPhoneNode | undefined;
  let oldUser: JourneyUser | undefined;
  let newUser: JourneyUser | undefined;
  try {
    oldPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.domainRecoveryPhone, PHONE_PATH_PORTS.hub, dataDir, oldRepo!);
    oldUser = await openUser(browser, 'OldPeer', 'phoneA', { baseUrl: oldPhone.url });
    newUser = await openUser(browser, 'NewPeer', 'phoneB');
    const oldId = await userId(oldUser.page);
    const newId = await userId(newUser.page);
    await expect.poll(async () => (await currentRoomId(oldUser!.page)) !== ''
      && (await currentRoomId(oldUser!.page)) === (await currentRoomId(newUser!.page)), { timeout: 60_000 }).toBe(true);

    const offer = async (sender: Page, receiver: Page, senderId: string, recipientId: string, label: string) => {
      const id = `mixed-${label}-${Date.now()}`;
      const title = `Mixed version ${label} ${id}`;
      await sender.evaluate(async ({ id, title, senderId, recipientId }) => {
        const app = (window as any).__iinpublic_app.getApp();
        const talk = { id, authorId: senderId, title, type: 'flow', questions: [{ id: 'q', text: `Continue with ${title}?`, answers: [
          { id: 'yes', text: 'Yes', isMatch: true }, { id: 'no', text: 'No', isIgnore: true },
        ] }] };
        // Match the normal offer journey: the author's collection owns the full Talk body.
        const myTalks = (window as any).__iinpublic_collection?.('myTalks') ?? {};
        myTalks[id] = { role: 'created', fullTalk: talk };
        localStorage.setItem('myTalks', JSON.stringify(myTalks));
        await app.offerTalkForE2e(talk, [recipientId]);
      }, { id, title, senderId, recipientId });
      await expect.poll(() => receiver.evaluate(async (expected) => {
        const app = (window as any).__iinpublic_app.getApp();
        return ((await app.getLocalIncomingClustersForE2e()) as any[]).some((entry) => entry.title === expected);
      }, title), { timeout: 60_000, message: `${label} Talk never arrived` }).toBe(true);
    };
    await offer(oldUser.page, newUser.page, oldId, newId, 'old-to-new');
    await offer(newUser.page, oldUser.page, newId, oldId, 'new-to-old');
  } finally {
    await closeUsers(oldUser, newUser);
    await oldPhone?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });
const write = async (page: Page, text: string) => {
  await page.locator('#conversation-message-input').fill(text);
  await page.locator('#send-conversation-message').click();
};
const shows = (page: Page, text: string) =>
  expect(page.locator('#conversation-messages').getByText(text, { exact: true })).toHaveCount(1, { timeout: 30_000 });

// Google Play follows the website by some days: both versions are in use, and an update keeps the data.
test('someone on the released version matches and chats with the new one, then updates and goes on', async ({ browser, request }) => {
  const oldRepo = process.env.E2E_LEGACY_PHONE_REPO;
  test.skip(!oldRepo, 'Requires an explicitly built legacy phone repository');
  test.skip(tooOldToTalkTo(oldRepo!), `Apps before ${FIRST_TO_TALK_TO} are refused (phone-path/46)`);
  test.setTimeout(420_000);
  await resetPhonePath(request);
  const dataDir = specDataDir('mixed-update', PHONE_PATH_SPEC_PORTS.domainRecoveryPhone);
  let oldPhone: SpecPhoneNode | undefined;
  let oldUser: JourneyUser | undefined;
  let newUser: JourneyUser | undefined;
  try {
    oldPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.domainRecoveryPhone, PHONE_PATH_PORTS.hub, dataDir, oldRepo!);
    oldUser = await openUser(browser, 'OldPeer', 'phoneA', { baseUrl: oldPhone.url, extraQuery: { skip_tour: '1' } });
    newUser = await openUser(browser, 'NewPeer', 'phoneB');
    const { aliceId: oldId, bobId: newId } = await matchIntoConversation(actor(oldUser), actor(newUser));
    await write(oldUser.page, 'from the old version');
    await shows(newUser.page, 'from the old version');
    await write(newUser.page, 'from the new version');
    await shows(oldUser.page, 'from the new version');

    const { context } = oldUser;
    // 1.0.395 itself loses its own message when it is closed within a second or so of sending it (2 of 3
    // runs, updated or not); writes are safe from 1.0.396 on.
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.E2E_LEGACY_SETTLE_MS ?? 10_000)));
    await oldUser.page.close();
    await oldPhone.stop();
    await write(newUser.page, 'while it updates');
    oldPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.domainRecoveryPhone, PHONE_PATH_PORTS.hub, dataDir);
    oldUser = await openUser(browser, 'OldPeer', 'phoneA', { baseUrl: oldPhone.url, context, extraQuery: { skip_tour: '1' } });
    expect(await userId(oldUser.page)).toBe(oldId);
    await reopenConversationFromContacts(oldUser.page, newId);
    for (const text of ['from the old version', 'from the new version', 'while it updates']) await shows(oldUser.page, text);
    await write(oldUser.page, 'updated');
    await shows(newUser.page, 'updated');
  } finally {
    await closeUsers(oldUser, newUser);
    await oldPhone?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
