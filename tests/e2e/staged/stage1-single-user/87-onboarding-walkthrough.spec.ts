/**
 * First-run product introduction, then the Talks tab with the starter interest tags (OPEN-87) and
 * the starter Talks: complete Talks in My Talks with Broadcast Off, which the user turns on, edits
 * or deletes like any Talk (spec §12.4, owner 2026-12-15; they replaced the demo-bot contacts).
 */
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { editTalkFromRow } from '../../helpers/open-talk-editor';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { afterNav, reloadAppReady } from '../../helpers/timing';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { starterTagsFor } from '../../../../src/shared/starter-tags';
import { starterTalkDrafts } from '../../../../src/web/ui/starter-talk-seeds';

const STARTER_TAGS = starterTagsFor('en');
const STARTER_TAG_COUNT = STARTER_TAGS.length;
const STARTER_TALK_TITLES = starterTalkDrafts('en').map((talk) => String(talk.title));

test.describe('First-run introduction', () => {
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    page = await context.newPage();
    await injectIdbClear(page);
  });

  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('introduces digital you first, then gives starter Talks to turn on, edit or delete', async () => {
    const p = page!;
    const url = new URL(webAppURLStableChatroom());
    url.searchParams.set('e2e_walkthrough', '1');
    await gotoWebApp(p, url.toString());
    await expect(p).toHaveTitle(/IinPublic — Build Your Digital You$/);

    const introduction = p.locator('[data-testid="walkthrough-modal"]');
    await expect(introduction).toBeVisible();
    await expect(p.locator('[data-testid="walkthrough-step-0"]')).toContainText('Build your digital you');
    await expect(p.getByTestId('walkthrough-tagline')).toHaveText('Ask once. Answer once. Never repeat yourself.');
    await expect(p.getByTestId('walkthrough-step-0')).toContainText('shares your questions with people nearby');
    await expect(p.getByTestId('walkthrough-step-0')).toContainText('Introvert? Shy? Let your digital you talk for you.');
    await expect(p.getByTestId('walkthrough-step-0')).toContainText('Talk at light speed: with hundreds of people, on hundreds of topics, at once.');
    await expect(p.getByTestId('walkthrough-step-0')).toContainText('uses your approved replies to answer repeat questions');
    await expect(p.locator('[data-testid="walkthrough-skip-btn"]')).toHaveCount(0);
    await expect(p.locator('[data-testid="walkthrough-back-btn"]')).toHaveCount(0);

    await p.locator('[data-testid="walkthrough-next-btn"]').click();
    const nearby = p.getByRole('dialog', { name: 'Nearby' });
    await expect(nearby.getByTestId('walkthrough-tagline')).toHaveText('Ask the people around you.');
    await expect(nearby).toContainText('Anyone up for tennis this weekend?');
    await expect(nearby).toContainText('Open Places to see who is nearby.');
    await expect(p.locator('[data-testid="walkthrough-back-btn"]')).toBeVisible();
    await p.locator('[data-testid="walkthrough-next-btn"]').click();
    const contacts = p.getByRole('dialog', { name: 'Contacts' });
    await expect(contacts.getByTestId('walkthrough-tagline')).toHaveText('Find someone who’s up for it.');
    await expect(contacts).toContainText('find each other in Contacts and start a one-to-one chat');
    await p.locator('[data-testid="walkthrough-next-btn"]').click();
    const talks = p.getByRole('dialog', { name: 'Talks' });
    await expect(talks.getByTestId('walkthrough-tagline')).toHaveText('Build a mini-app in your own words.');
    await expect(talks).toContainText('If someone says yes, ask which day works.');
    await p.locator('[data-testid="walkthrough-back-btn"]').click();
    await expect(p.locator('[data-testid="walkthrough-step-2"]')).toBeVisible();
    await p.locator('[data-testid="walkthrough-close-btn"]').click();
    await expect(introduction).toHaveCount(0);
    // Closing the introduction opens Talks by itself: the starter interest tags come in.
    await expect(p.locator('.nav-btn[data-view="talks"]')).toHaveClass(/active/);
    const incoming = p.locator('.talk-list-item[data-role="incoming"]');
    await expect(incoming).toHaveCount(STARTER_TAG_COUNT);
    await expect(incoming.first()).toHaveAttribute('data-starter-tag', 'true');
    await expect(incoming.first()).toContainText(`${STARTER_TAGS[0]!.emoji} ${STARTER_TAGS[0]!.text}`);
    // Grouped under icon headings, one per group, the first above the first tag.
    const headings = p.locator('[data-testid="starter-tag-group-heading"]');
    await expect(headings.first()).toContainText(STARTER_TAGS[0]!.group.label);
    await expect(headings).toHaveCount(new Set(STARTER_TAGS.map((tag) => tag.group.id)).size);
    // The first section is open, the others wait closed (UI-9); a tap opens one.
    await expect(headings.first()).toHaveAttribute('aria-expanded', 'true');
    await expect(headings.nth(1)).toHaveAttribute('aria-expanded', 'false');
    const second = p.locator(`.talk-tag-chip[data-starter-group="${await headings.nth(1).getAttribute('data-starter-group')}"]`).first();
    await expect(second).toBeHidden();
    await headings.nth(1).click();
    await expect(second).toBeVisible();
    await expect.poll(() => p.evaluate(() => localStorage.getItem('iinpublic_actionable_guide_seen_v1'))).toBe('true');
    // After the last starter tag: "Create my tag".
    const prompt = p.locator('[data-testid="starter-tag-create-prompt"]');
    await expect(prompt).toHaveCount(1);
    await expect.poll(() => prompt.evaluate((element) =>
      element.previousElementSibling?.lastElementChild?.getAttribute('data-starter-tag') === 'true')).toBe(true);
    await prompt.locator('[data-testid="starter-tag-create-btn"]').click();
    await expect(p.locator('#talk-editor-form')).toBeVisible();
    await expect(p.locator('input[name="talk-type-radio"][value="tag"]')).toBeChecked();
    await p.locator('#close-talk-editor-btn').click();

    // The starter Talks are the user's own Talks, every one with Broadcast Off.
    const mine = p.locator('.talk-list-item.talk-direction-out');
    await expect(mine).toHaveCount(STARTER_TALK_TITLES.length, { timeout: 15_000 });
    for (const title of STARTER_TALK_TITLES) {
      const row = mine.filter({ hasText: title });
      await expect(row).toHaveCount(1);
      await expect(row).toHaveClass(/talk-broadcast-disabled/);
      await expect(row.locator('.talk-broadcast-toggle-checkbox')).not.toBeChecked();
    }
    const stored = () => p.evaluate(async () => {
      const talks: Record<string, any> = await (window as any).__iinpublic_collection('myTalks');
      return Object.values(talks).map((entry: any) => ({ title: entry.title, role: entry.role, disabled: entry.disabled === true, starter: entry.fullTalk?.starterContactId ?? null }));
    });
    expect((await stored()).every((entry) => entry.role === 'created' && entry.disabled && entry.starter === null)).toBe(true);

    // Turn one on with the normal Broadcast switch.
    const coffee = mine.filter({ hasText: STARTER_TALK_TITLES[0]! });
    await coffee.locator('.talk-broadcast-toggle-checkbox').check();
    await expect(coffee).toHaveClass(/talk-broadcast-enabled/);
    await expect.poll(async () => (await stored()).find((entry) => entry.title === STARTER_TALK_TITLES[0])?.disabled).toBe(false);

    // Edit one in the normal editor, from the Talk's page.
    await editTalkFromRow(p, mine.filter({ hasText: STARTER_TALK_TITLES[2]! }));
    const edited = `${STARTER_TALK_TITLES[2]} (edited)`;
    await p.locator('#talk-title').fill(edited);
    await p.click('#talk-submit-btn');
    await expect(mine.filter({ hasText: edited })).toHaveCount(1, { timeout: 15_000 });
    await expect(mine.filter({ hasText: edited })).toHaveClass(/talk-broadcast-disabled/); // an edit keeps it off

    // Saved: the Talk's page again. ‹ leads back to the list.
    await p.locator('#survey-stats-close-btn').click();

    // Delete one with the row's ✕.
    const language = mine.filter({ hasText: STARTER_TALK_TITLES[1]! });
    await language.locator('[data-testid="talk-row-pass"]').click();
    await expect(mine.filter({ hasText: STARTER_TALK_TITLES[1]! })).toHaveCount(0);

    // No demo bots in Contacts any more.
    await p.locator('.nav-btn[data-view="contacts"]').click();
    await afterNav();
    await expect(p.locator('.starter-practice-contact')).toHaveCount(0);
    await expect(p.locator('#contacts-remove-btn')).toHaveCount(0);

    // After a reload the deleted starter Talk stays deleted and none is made again.
    await reloadAppReady(p);
    await expect(introduction).toHaveCount(0);
    await p.locator('.nav-btn[data-view="talks"]').click();
    await afterNav();
    await expect(mine).toHaveCount(STARTER_TALK_TITLES.length - 1, { timeout: 15_000 });
    await expect(mine.filter({ hasText: STARTER_TALK_TITLES[1]! })).toHaveCount(0);
    await expect(mine.filter({ hasText: STARTER_TALK_TITLES[0]! })).toHaveClass(/talk-broadcast-enabled/);
    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.help);
    await expect(p.locator('[data-testid="settings-start-guide-btn"]')).toHaveText('Build your digital you');
  });

  test('a new user on a Chinese device starts in Chinese, with Chinese starter tags and filter labels', async ({ browser }) => {
    // The device language decides only a new user's first language (owner 2026-12-19).
    const zhContext = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-TW' });
    const p = await zhContext.newPage();
    try {
      await injectIdbClear(p);
      const url = new URL(webAppURLStableChatroom());
      url.searchParams.set('e2e_walkthrough', '1');
      await gotoWebApp(p, url.toString());
      await expect(p.getByTestId('walkthrough-tagline')).toHaveText('问一次，答一次，再也不用重复。');
      await p.locator('[data-testid="walkthrough-close-btn"]').click();
      await expect(p.locator('.nav-btn[data-view="talks"] .nav-label')).toHaveText('话题');
      await expect(p.locator('.talks-filter-label[data-talks-filter-label="in"]')).toHaveText('收到');
      await expect(p.locator('.talks-filter-label[data-talks-filter-label="survey"]')).toHaveText('问卷');
      await expect(p.locator('.talk-list-item[data-role="incoming"]')).toHaveCount(starterTagsFor('zh').length);
      await expect(p.locator('#talks-list')).toContainText(starterTagsFor('zh')[0]!.text);
      expect(await p.evaluate(() => localStorage.getItem('iinpublic_ui_language'))).toBe('zh');
      // One language by default, the system's; the user adds more in Settings.
      await expect.poll(() => p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.languages)).toEqual(['zh']);
      await expect.poll(() => p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.talkFilters?.allowedLanguages)).toEqual(['zh']);
      await p.locator('.nav-btn[data-view="settings"]').click();
      await afterNav();
      await openSettingsSection(p, SETTINGS_SECTION.languages);
      await expect(p.locator('#settings-ui-language')).toHaveValue('zh');
    } finally {
      await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
      await zhContext.close().catch(() => {});
    }
  });

  test('keeps the introduction usable at a 320px phone width', async () => {
    const p = page!;
    await p.setViewportSize({ width: 320, height: 700 });
    const url = new URL(webAppURLStableChatroom());
    url.searchParams.set('e2e_walkthrough', '1');
    await gotoWebApp(p, url.toString());

    await expect(p.locator('[data-testid="walkthrough-next-btn"]')).toBeInViewport();
    await expect(p.getByTestId('walkthrough-tagline')).toHaveText('Ask once. Answer once. Never repeat yourself.');

    const tour = p.getByTestId('walkthrough-modal');
    await tour.getByRole('button', { name: 'Talks', exact: true }).click();
    await expect(p.getByRole('dialog', { name: 'Talks' }).getByRole('button', { name: 'Next' })).toBeInViewport();
    await tour.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = p.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByTestId('walkthrough-tagline')).toHaveText('Your identity. Your data. Your connections.');
    await expect(settings).toContainText('You choose what to share and who you connect with.');
    await expect(settings.getByTestId('walkthrough-points')).toContainText('Open source.');
    await expect(settings.getByTestId('walkthrough-points')).toContainText('Peer-to-peer by design.');
    await expect(settings.getByRole('button', { name: 'Get started' })).toBeInViewport();

    const widths = await p.locator('[data-testid="walkthrough-modal"]').evaluate((element) => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
    await p.locator('[data-testid="walkthrough-close-btn"]').click();
    await expect(p.locator('.nav-btn[data-view="talks"]')).toHaveClass(/active/);
    await expect(p.locator('.talk-list-item[data-role="incoming"]')).toHaveCount(STARTER_TAG_COUNT);
  });
});
