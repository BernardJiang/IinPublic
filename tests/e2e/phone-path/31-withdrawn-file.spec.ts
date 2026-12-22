/**
 * D10 on the phone route: a withdrawn Talk's file (2026-12-22). The bytes live in each phone's
 * node; Bob's asks Alice's over their DM link.
 */
import { expect, test, type Page } from '@playwright/test';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { readCreatedTalkFromMyTalks } from '../helpers/talk-demo-ui';
import type { TestActor } from '../helpers/test-actor';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath, userId, type JourneyUser } from './phone-path-helpers';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

/** Bytes of a file this phone holds itself (its own window's view); 0 when it has none. */
const heldBytes = (page: Page, cid: string) => page.evaluate(async (wanted) =>
  (await (window as any).__iinpublic_app.getApp().contentNodeService.readLocalBlock(wanted))?.length ?? 0, cid);

test.describe('The file of a withdrawn Talk', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => { await resetPhonePath(request); });
  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('a Talk turned off stops giving its file, turned on gives it again, deleted removes it', async ({ browser }) => {
    test.setTimeout(100_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    await talkMatchChatJourney(actor(alice), actor(bob));
    const [a, b] = [alice.page, bob.page];
    const [aliceId, bobId] = [await userId(a), await userId(b)];
    a.setDefaultTimeout(20_000);
    // The journey ends in Alice's chat, which covers the tabs.
    for (const back of ['#back-from-conversation', '#back-from-peer-detail']) {
      await a.locator(back).evaluate((button) => (button as HTMLElement).click());
    }
    const conversationId = `conv_pair_${[aliceId, bobId].sort().join('_')}`;

    const talkWithFile = async (title: string) => {
      const text = `${title} bytes`;
      await createSimpleFlowTalk(a, title, 'Yes', 'No', { isPublic: false, attachment: { name: 'menu.txt', mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') } });
      const { talkId } = await readCreatedTalkFromMyTalks(a, title);
      const cid = await a.evaluate((id) => {
        const entry = ((window as any).__iinpublic_collection('myTalks') as any)[id];
        return String((entry.fullTalk ?? entry).ipfsAttachments[0].cid);
      }, talkId);
      expect(await heldBytes(a, cid)).toBe(text.length);
      return { talkId, cid, size: text.length };
    };
    /** Bob's phone asks Alice's for the file, as someone who has its link can. */
    const ask = (cid: string) => b.evaluate(async ([conversation, me, other, wanted]) => {
      const app = (window as any).__iinpublic_app.getApp();
      await app.conversationService.requestAttachment(conversation, me, other, wanted);
    }, [conversationId, bobId, aliceId, cid] as const);
    const turn = async (talkId: string, on: boolean) => {
      await a.locator('.nav-btn[data-view="talks"]').evaluate((button) => (button as HTMLElement).click());
      const toggle = a.locator(`.talk-list-item[data-role="created"][data-talk-id="${talkId}"] .talk-broadcast-toggle-checkbox`);
      await (on ? toggle.check() : toggle.uncheck());
      // The app took the change to its record of the Talk's files, and the node did its part.
      const changedAt = Date.now();
      await expect.poll(() => a.evaluate(async (id) => {
        const files = (window as any).__iinpublic_app.getApp().contentNodeService;
        await files.settled();
        return Boolean(files.records()[id]?.withheld);
      }, talkId), { timeout: 15_000, intervals: [100] }).toBe(!on);
      console.log(`[withdrawn-file] ${on ? 'offered' : 'withheld'} ${Date.now() - changedAt} ms after the switch`);
    };

    const menu = await talkWithFile(`Menu ${Date.now()}`);
    await turn(menu.talkId, true);
    await turn(menu.talkId, false);
    expect(await heldBytes(a, menu.cid), 'Alice keeps her own file while the Talk is off').toBe(menu.size);
    await ask(menu.cid);
    await b.waitForTimeout(9_000); // past the point where a stalled request is asked again
    expect(await heldBytes(b, menu.cid), 'a Talk that is off gave its file').toBe(0);
    await turn(menu.talkId, true);
    await ask(menu.cid);
    await expect.poll(() => heldBytes(b, menu.cid), { timeout: 30_000, message: 'the Talk is on again but its file did not come' }).toBe(menu.size);

    const flyer = await talkWithFile(`Flyer ${Date.now()}`);
    await a.evaluate((id) => (window as any).__iinpublic_app.getApp().uiManager.deleteMyTalk(id), flyer.talkId);
    await expect.poll(() => heldBytes(a, flyer.cid), { timeout: 30_000, message: 'the deleted Talk left its file on the phone' }).toBe(0);
    await ask(flyer.cid);
    await b.waitForTimeout(3_000);
    expect(await heldBytes(b, flyer.cid)).toBe(0);
    expect(await heldBytes(a, menu.cid), 'the other Talk keeps its file').toBe(menu.size);
  });
});
