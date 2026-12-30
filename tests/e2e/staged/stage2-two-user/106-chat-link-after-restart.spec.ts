/**
 * J-CHAT-07 — One of two linked people restarts the app and opens the chat at once: the two are linked
 * again within seconds, without either writing.
 *
 * Companion doc: tests/e2e/staged/stage2-two-user/106-chat-link-after-restart.md
 */
import { chromium, type Browser } from '@playwright/test';
import { expect, test } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless, waitForAppReady } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { waitForDirectP2PChannel, warmDirectP2PSession } from '../../helpers/p2p-transport-e2e';
import { matchIntoConversation } from '../../journeys/talk-match-chat-journey';

for (const restarts of ['the one who dials', 'the one who answers'] as const) {
  test(`the chat is linked again after a restart of ${restarts}`, async () => {
    test.setTimeout(180_000);
    await clearGunForStage2Spec();
    const browsers: Browser[] = [];
    const open = async (label: string, name: string) => {
      const browser = await chromium.launch({ headless });
      browsers.push(browser);
      return (await bootstrapUser(browser, label, name)).page;
    };
    try {
      const [alice, bob] = await Promise.all([open('Alice', 'Alice Again'), open('Bob', 'Bob Again')]);
      const { aliceId, bobId } = await matchIntoConversation({ id: 'Alice', runtime: 'browser', page: alice }, { id: 'Bob', runtime: 'browser', page: bob });
      const chat = await alice.evaluate((id) => (Object.values((window as any).__iinpublic_collection('myConversations')) as any[]) // eslint-disable-line @typescript-eslint/no-explicit-any
        .find((row) => row?.otherUserId === id).conversationId as string, bobId);
      await warmDirectP2PSession(alice, chat);
      await warmDirectP2PSession(bob, chat);
      await Promise.all([waitForDirectP2PChannel(alice, chat), waitForDirectP2PChannel(bob, chat)]);

      // The person with the lower ID makes the offers.
      const page = (aliceId.localeCompare(bobId) < 0) === (restarts === 'the one who dials') ? alice : bob;
      await page.reload();
      await waitForAppReady(page, 60_000);
      const started = Date.now();
      await warmDirectP2PSession(page, chat);
      await waitForDirectP2PChannel(page, chat);
      console.log(`[relink] ${restarts}: ${Date.now() - started} ms`);
    } finally {
      await Promise.allSettled(browsers.map((browser) => browser.close()));
    }
  });
}
