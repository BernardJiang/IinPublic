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
import { createFlowTalkForLifecycle, flowMatchAnswerIds } from '../../helpers/talk-lifecycle-fixtures';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';

test.describe('Talk lifecycle: stranger before match, then contact', () => {
  let browsers: ThreeBrowsers;
  let browserTom: Browser;
  let browserJerry: Browser;
  let contextTom: BrowserContext | undefined;
  let contextJerry: BrowserContext | undefined;
  let pageTom: Page | undefined;
  let pageJerry: Page | undefined;

  const MATCH_TALK = 'Lifecycle Stranger Match';

  test.beforeAll(async () => {
    await clearGunForStage3Spec();
    browsers = await launchThreeBrowsers();
    browserTom = browsers.tom;
    browserJerry = browsers.jerry;
  });

  test.beforeEach(async () => {
    await resetTalksMatchingSession(
      { tom: pageTom, jerry: pageJerry },
      { tom: contextTom, jerry: contextJerry },
      clearGunForStage3Spec,
    );
    pageTom = pageJerry = undefined;
    contextTom = contextJerry = undefined;
  });

  test.afterAll(async () => {
    await finalCleanupPages(
      { tom: pageTom, jerry: pageJerry },
      { tom: contextTom, jerry: contextJerry },
    );
    await shutdownThreeBrowsers(browsers);
    await clearGunForStage3Spec();
  });

  test('shows stranger in contacts after match without a saved relationship label', async () => {
    test.setTimeout(360_000);
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom Lifecycle');
    contextTom = tom.context;
    pageTom = tom.page;
    await openCurrentChatroom(pageTom);
    await afterSync();

    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Lifecycle');
    contextJerry = jerry.context;
    pageJerry = jerry.page;
    await openCurrentChatroom(pageJerry);
    await afterSync();

    const created = await createFlowTalkForLifecycle(pageTom, MATCH_TALK, { matchText: 'Yes, lets meet.', ignoreText: 'No thanks.' });
    await pageTom.click('.nav-btn[data-view="chatrooms"]');
    await afterSync();
    await waitForDistinctGunPeersExcludingSelf(pageTom, 1, 120_000);
    await clickBroadcastUntilBulkAck(pageTom);
    await completeTalkInAppByAnswerIds(
      pageJerry,
      created.talkId,
      created.talkData,
      flowMatchAnswerIds(),
      'match',
    );
    await waitForStatusBarMatchCountAtLeast(pageTom, 1, 120_000);

    await pageTom.click('.nav-btn[data-view="contacts"]');
    await waitForTabActive(pageTom, 'contacts');
    await afterSync();
    const jerryRow = pageTom.locator('#contacts-list .contact-item').filter({ hasText: 'Jerry Lifecycle' });
    await expect(jerryRow).toBeVisible({ timeout: 60_000 });
    // A row names a relationship only when one is saved (UI-14); a stranger's shows the match alone.
    await expect(jerryRow).toContainText(/1 match/i);
    await expect(jerryRow).not.toContainText(/Stranger|Friend/i);
    await afterAction();
  });
});
