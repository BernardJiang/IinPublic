/**
 * Phase D4 — flow talk: one match and one mismatch responder; OUT/IN, Contacts, Me, conversations.
 */
import { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { afterAction, afterSync } from '../../helpers/timing';
import {
  clickBroadcastUntilBulkAck,
  completeTalkInAppByAnswerIds,
  waitForDistinctGunPeersExcludingSelf,
} from '../../helpers/talk-demo-ui';
import { waitForStatusBarMatchCountAtLeast } from '../../helpers/durable-ui';
import {
  expectActiveTransportMode,
  expectConversationTransportModeForPeerId,
} from '../../helpers/p2p-transport-e2e';
import { waitForServerConversations } from '../../helpers/talk-lifecycle-e2e';
import {
  createFlowTalkForLifecycle,
  flowMatchAnswerIds,
  flowIgnoreAnswerIds,
  LIFECYCLE_FLOW_MATCH_TEXT,
  LIFECYCLE_FLOW_IGNORE_TEXT,
} from '../../helpers/talk-lifecycle-fixtures';
import {
  bootstrapUser,
  finalCleanupPages,
  resetTalksMatchingSession,
  waitForTabActive,
} from '../../helpers/talks-matching-flow';
import {
  launchThreeBrowsers,
  shutdownThreeBrowsers,
  type ThreeBrowsers,
} from '../../helpers/talks-matching-browsers';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';

const FLOW_TITLE = 'Lifecycle Matrix Flow';

test.describe('Talk lifecycle — flow multi-responder matrix (D4)', () => {
  let browsers: ThreeBrowsers;
  let browserTom: Browser;
  let browserJerry: Browser;
  let browserBob: Browser;
  let contextTom: BrowserContext | undefined;
  let contextJerry: BrowserContext | undefined;
  let contextBob: BrowserContext | undefined;
  let pageTom: Page | undefined;
  let pageJerry: Page | undefined;
  let pageBob: Page | undefined;

  test.beforeAll(async () => {
    await clearGunForStage3Spec();
    browsers = await launchThreeBrowsers();
    browserTom = browsers.tom;
    browserJerry = browsers.jerry;
    browserBob = browsers.bob;
  });

  test.beforeEach(async () => {
    await resetTalksMatchingSession(
      { tom: pageTom, jerry: pageJerry, bob: pageBob },
      { tom: contextTom, jerry: contextJerry, bob: contextBob },
      clearGunForStage3Spec,
    );
    pageTom = pageJerry = pageBob = undefined;
    contextTom = contextJerry = contextBob = undefined;
  });

  test.afterAll(async () => {
    await finalCleanupPages(
      { tom: pageTom, jerry: pageJerry, bob: pageBob },
      { tom: contextTom, jerry: contextJerry, bob: contextBob },
    );
    await shutdownThreeBrowsers(browsers);
    await clearGunForStage3Spec();
  });

  test('match and mismatch responders stay isolated across conversations, contacts, and Me', async () => {
    test.setTimeout(420_000);
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom Matrix');
    contextTom = tom.context;
    pageTom = tom.page;
    await openCurrentChatroom(pageTom);
    await afterSync();

    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Matrix');
    contextJerry = jerry.context;
    pageJerry = jerry.page;
    await openCurrentChatroom(pageJerry);
    await afterSync();

    const bob = await bootstrapUser(browserBob, 'Bob', 'Bob Matrix');
    contextBob = bob.context;
    pageBob = bob.page;
    await openCurrentChatroom(pageBob);
    await afterSync();

    const created = await createFlowTalkForLifecycle(pageTom, FLOW_TITLE, {
      matchText: LIFECYCLE_FLOW_MATCH_TEXT,
      ignoreText: LIFECYCLE_FLOW_IGNORE_TEXT,
    });
    await pageTom.click('.nav-btn[data-view="chatrooms"]');
    await afterSync();
    await waitForDistinctGunPeersExcludingSelf(pageTom, 2, 120_000);
    await clickBroadcastUntilBulkAck(pageTom);

    await completeTalkInAppByAnswerIds(
      pageJerry,
      created.talkId,
      created.talkData,
      flowMatchAnswerIds(),
      'match',
    );
    await completeTalkInAppByAnswerIds(
      pageBob,
      created.talkId,
      created.talkData,
      flowIgnoreAnswerIds(),
      'mismatch',
    );

    await waitForStatusBarMatchCountAtLeast(pageTom, 1, 120_000);
    await waitForServerConversations(pageTom, 1);
    await waitForServerConversations(pageJerry, 1);
    await expectActiveTransportMode(pageTom, 'direct-p2p');
    await expectActiveTransportMode(pageJerry, 'direct-p2p');
    const jerryMatrixId = await pageJerry.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id);
    await expectConversationTransportModeForPeerId(pageTom, jerryMatrixId, 'direct-p2p');

    await expect
      .poll(
        async () =>
          pageTom.evaluate(() => {
            const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
            const names = Object.values(conversations)
              .filter((c: any) => c?.supportChannel !== true)
              .map((c: any) => c?.otherUserName);
            return { count: names.length, hasJerry: names.includes('Jerry Matrix'), hasBob: names.includes('Bob Matrix') };
          }),
        { timeout: 30_000 },
      )
      .toEqual({ count: 1, hasJerry: true, hasBob: false });

    await pageTom.click('.nav-btn[data-view="contacts"]');
    await waitForTabActive(pageTom, 'contacts');
    await afterSync();
    const jerryContact = pageTom.locator('#contacts-list .contact-item').filter({ hasText: 'Jerry Matrix' });
    const bobContact = pageTom.locator('#contacts-list .contact-item').filter({ hasText: 'Bob Matrix' });
    await expect(jerryContact).toBeVisible({ timeout: 60_000 });
    // A row names a relationship only when one is saved (UI-14); a stranger's shows the match alone.
    await expect(jerryContact).toContainText(/1 match/i);
    await expect(jerryContact).not.toContainText(/Stranger|Friend/i);
    await expect(bobContact).toBeVisible({ timeout: 60_000 });

    // docs/TODO.md §LL.2 follow-up: the row's visible content is the question prompt
    // ("Would you like to discuss ${title}?"), which still contains FLOW_TITLE as a substring
    // so the row lookup is unaffected; the Match/Mismatch outcome is now carried on the row's
    // own data-outcome attribute, no popup anymore.
    await pageJerry.click('.nav-btn[data-view="me"]');
    await waitForTabActive(pageJerry, 'me');
    await afterSync();
    const jerryRow = pageJerry.locator('#answers-content .answer-talk-item').filter({ hasText: FLOW_TITLE }).first();
    await expect(jerryRow).toBeVisible({ timeout: 30_000 });
    await expect(jerryRow).toHaveAttribute('data-outcome', 'match');

    await pageBob.click('.nav-btn[data-view="me"]');
    await waitForTabActive(pageBob, 'me');
    await afterSync();
    const bobRow = pageBob.locator('#answers-content .answer-talk-item').filter({ hasText: FLOW_TITLE }).first();
    await expect(bobRow).toBeVisible({ timeout: 30_000 });
    await expect(bobRow).toHaveAttribute('data-outcome', 'mismatch');

    await afterAction();
  });
});
