import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { bootstrapUser, finalCleanupPages, waitForIncomingTalkClusterOnLocalGun } from '../../helpers/talks-matching-flow';
import { launchThreeBrowsers, shutdownThreeBrowsers, type ThreeBrowsers } from '../../helpers/talks-matching-browsers';
import { getCurrentUserId } from '../../helpers/reputation-e2e-helpers';
import { waitForDistinctGunPeersExcludingSelf, submitTalkEditorAndWaitForOut } from '../../helpers/talk-demo-ui';
import { selectTalkEditorType } from '../../helpers/talk-editor-e2e';
import { editTalkFromRow, openTalkEditor } from '../../helpers/open-talk-editor';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';

test('contact-group exclusions are enforced at each receiver', async () => {
  test.setTimeout(300_000);
  await clearGunForStage3Spec();
  const browsers: ThreeBrowsers = await launchThreeBrowsers();
  let tom: Page | undefined;
  let jerry: Page | undefined;
  let bob: Page | undefined;
  let tomContext: BrowserContext | undefined;
  let jerryContext: BrowserContext | undefined;
  let bobContext: BrowserContext | undefined;
  try {
    const a = await bootstrapUser(browsers.tom, 'Tom', 'Group Sender');
    tom = a.page; tomContext = a.context;
    await openCurrentChatroom(tom);
    const b = await bootstrapUser(browsers.jerry, 'Jerry', 'Group Jerry');
    jerry = b.page; jerryContext = b.context;
    await openCurrentChatroom(jerry);
    const c = await bootstrapUser(browsers.bob, 'Bob', 'Group Bob');
    bob = c.page; bobContext = c.context;
    await openCurrentChatroom(bob);
    const [jerryId, bobId] = await Promise.all([getCurrentUserId(jerry), getCurrentUserId(bob)]);
    expect(jerryId && bobId && jerryId !== bobId).toBeTruthy();
    await waitForDistinctGunPeersExcludingSelf(tom, 2, 120_000);
    await tom.evaluate(async ({ jerryId: j, bobId: bId }) => {
      const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
      if (!ui?.saveKnownPerson) throw new Error('Missing contact editor');
      await ui.saveKnownPerson(j, { labels: ['friend'] });
      await ui.saveKnownPerson(bId, { labels: ['friend'] });
    }, { jerryId, bobId });

    const title = `Private group exclusion ${Date.now()}`;
    await tom.click('.nav-btn[data-view="talks"]');
    await openTalkEditor(tom);
    await tom.fill('#talk-title', title);
    await selectTalkEditorType(tom, 'flow');
    const question = tom.locator('.question-item').first();
    await question.locator('.question-text').fill('Would you like to join this activity?');
    await question.locator('.answer-item').nth(0).locator('.answer-text').fill('Yes.');
    await question.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
    await question.locator('.answer-item').nth(1).locator('.answer-text').fill('No.');
    await question.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
    await tom.locator('#talk-send-to-chatroom').uncheck();
    await submitTalkEditorAndWaitForOut(tom, title);
    let currentTitle = title;

    async function sendOnly(name: string, expectedOffers = 1, available = 2): Promise<void> {
      await tom!.click('.nav-btn[data-view="contacts"]');
      await tom!.click('#contacts-broadcast-group-btn');
      await tom!.locator('#broadcast-group-select').selectOption('friend');
      const modal = tom!.getByTestId('broadcast-group-modal');
      await expect(modal.getByTestId('broadcast-group-recipient')).toHaveCount(available);
      const options = modal.locator('#broadcast-group-talk-select option');
      const talkOption = options.filter({ hasText: currentTitle });
      await modal.locator('#broadcast-group-talk-select').selectOption((await talkOption.getAttribute('value'))!);
      const excluded = modal.locator('#broadcast-group-recipients label').filter({ hasNotText: name }).locator('input');
      if (available > 1) await excluded.uncheck();
      await modal.getByTestId('broadcast-group-confirm').click();
      await expect(modal).toHaveCount(0);
      const result = tom!.locator('.notification').filter({ hasText: `Offer queued for ${expectedOffers} of 1 selected people` });
      await expect(result).toBeVisible({ timeout: 30_000 });
      if (expectedOffers === 0) await expect(result).toContainText('1 previously offered or exchanged');
      await result.click();
    }

    await sendOnly('Group Jerry');
    await waitForIncomingTalkClusterOnLocalGun(jerry, title, { timeout: 60_000, polling: 500 });
    // Allow the exchange to settle, then check the excluded receiver's own graph.
    await tom.waitForTimeout(4_000);
    const bobTitles = await bob.evaluate(async () => ((await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? []).map((row: any) => row.title));
    expect(bobTitles).not.toContain(title);
    await sendOnly('Group Bob');
    await waitForIncomingTalkClusterOnLocalGun(bob, title, { timeout: 60_000, polling: 500 });
    // An explicit repeat of the same version is reported as already offered and does not
    // produce a second incoming Talk.
    await sendOnly('Group Jerry', 0);
    const jerryTitles = await jerry.evaluate(async () => ((await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? []).map((row: any) => row.title));
    expect(jerryTitles.filter((value: string) => value === title)).toHaveLength(1);

    // Editing creates a new version, which may be deliberately offered to the same contact.
    currentTitle = `${title} edited`;
    await tom.click('.nav-btn[data-view="talks"]');
    await editTalkFromRow(tom, tom.locator('.talk-list-item').filter({ hasText: title }).first());
    await expect(tom.locator('#talk-editor-form')).toBeVisible();
    await tom.fill('#talk-title', currentTitle);
    await tom.locator('.question-item').first().locator('.question-text').fill('Would you like to join this activity next week?');
    await expect(tom.locator('#talk-send-chatroom-group')).toBeHidden();
    await submitTalkEditorAndWaitForOut(tom, currentTitle);
    const editedIsPrivate = await tom.evaluate((editedTitle) => Object.values<any>((window as any).__iinpublic_collection?.('myTalks') ?? {}).some((entry) => entry.title === editedTitle && entry.disabled === true), currentTitle);
    expect(editedIsPrivate).toBe(true);
    await sendOnly('Group Jerry');
    await waitForIncomingTalkClusterOnLocalGun(jerry, currentTitle, { timeout: 60_000, polling: 500 });
    const bobEditedTitles = await bob.evaluate(async () => ((await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? []).map((row: any) => row.title));
    expect(bobEditedTitles).not.toContain(currentTitle);

    // Blocking takes effect immediately in the same current-user state as the Contacts action.
    await tom.evaluate((id) => {
      const user = (window as any).__iinpublic_app.getApp().currentUser;
      user.blockedUserIds = [...new Set([...(user.blockedUserIds ?? []), id])];
    }, bobId);
    const blockedTitle = `${title} after block`;
    await tom.click('.nav-btn[data-view="talks"]');
    await editTalkFromRow(tom, tom.locator('.talk-list-item').filter({ hasText: currentTitle }).first());
    await tom.fill('#talk-title', blockedTitle);
    await tom.locator('.question-item').first().locator('.question-text').fill('Would you like to join this activity next month?');
    await submitTalkEditorAndWaitForOut(tom, blockedTitle);
    currentTitle = blockedTitle;
    await sendOnly('Group Jerry', 1, 1);
    await waitForIncomingTalkClusterOnLocalGun(jerry, blockedTitle, { timeout: 60_000, polling: 500 });
    await tom.waitForTimeout(4_000);
    const bobAfterBlock = await bob.evaluate(async () => ((await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? []).map((row: any) => row.title));
    expect(bobAfterBlock).not.toContain(blockedTitle);

    // A public Talk still participates in automatic exchange; the deliberate group action
    // must leave that setting on and explain the already-offered version.
    const publicTitle = `Public group ${Date.now()}`;
    await tom.click('.nav-btn[data-view="talks"]');
    await openTalkEditor(tom);
    await tom.fill('#talk-title', publicTitle);
    await selectTalkEditorType(tom, 'flow');
    const publicQuestion = tom.locator('.question-item').first();
    await publicQuestion.locator('.question-text').fill('Would you like to join a public activity?');
    await publicQuestion.locator('.answer-item').nth(0).locator('.answer-text').fill('Yes.');
    await publicQuestion.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
    await publicQuestion.locator('.answer-item').nth(1).locator('.answer-text').fill('No.');
    await publicQuestion.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
    await expect(tom.locator('#talk-send-to-chatroom')).toBeChecked();
    await submitTalkEditorAndWaitForOut(tom, publicTitle);
    await waitForIncomingTalkClusterOnLocalGun(jerry, publicTitle, { timeout: 60_000, polling: 500 });
    currentTitle = publicTitle;
    await sendOnly('Group Jerry', 0, 1);
    const publicStillOn = await tom.evaluate((name) => Object.values<any>((window as any).__iinpublic_collection?.('myTalks') ?? {}).some((entry) => entry.title === name && entry.disabled !== true), publicTitle);
    expect(publicStillOn).toBe(true);
  } finally {
    await finalCleanupPages({ tom, jerry, bob }, { tom: tomContext, jerry: jerryContext, bob: bobContext });
    await shutdownThreeBrowsers(browsers);
    await clearGunForStage3Spec();
  }
});
