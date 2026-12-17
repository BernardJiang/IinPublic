/**
 * First-run product introduction, then the Talks tab with the starter interest tags first and the
 * removable demo contacts' Talks last (OPEN-87).
 */
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { afterNav, reloadAppReady } from '../../helpers/timing';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { starterTagsFor } from '../../../../src/shared/starter-tags';
import { rowToolbarAction } from '../../helpers/list-row-actions';

const STARTER_TAGS = starterTagsFor('en');
const STARTER_TAG_COUNT = STARTER_TAGS.length;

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

  test('introduces digital you first, then lets a demo contact be removed', async () => {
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
    await expect(p.getByTestId('walkthrough-step-0')).toContainText('uses your approved replies to answer repeat questions');
    await expect(p.locator('[data-testid="walkthrough-skip-btn"]')).toHaveCount(0);
    await expect(p.locator('[data-testid="walkthrough-back-btn"]')).toHaveCount(0);

    await p.locator('[data-testid="walkthrough-next-btn"]').click();
    const nearby = p.getByRole('dialog', { name: 'Nearby' });
    await expect(nearby.getByTestId('walkthrough-tagline')).toHaveText('Ask the people around you.');
    await expect(nearby).toContainText('Anyone up for tennis this weekend?');
    await expect(nearby).toContainText('Find Nearby in Chatrooms.');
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
    // Closing the introduction opens Talks by itself: starter interest tags first, demo Talks last.
    await expect(p.locator('.nav-btn[data-view="talks"]')).toHaveClass(/active/);
    const incoming = p.locator('.talk-list-item[data-role="incoming"]');
    await expect(incoming).toHaveCount(STARTER_TAG_COUNT + 7);
    await expect(incoming.first()).toHaveAttribute('data-starter-tag', 'true');
    await expect(incoming.first()).toContainText(`${STARTER_TAGS[0]!.emoji} ${STARTER_TAGS[0]!.text}`);
    // Grouped under icon headings, one per group, the first above the first tag.
    const headings = p.locator('[data-testid="starter-tag-group-heading"]');
    await expect(headings.first()).toContainText(STARTER_TAGS[0]!.group.label);
    // One per starter group, plus the Tag Guide demo's.
    await expect(headings).toHaveCount(new Set(STARTER_TAGS.map((tag) => tag.group.id)).size + 1);
    await expect(incoming.nth(STARTER_TAG_COUNT - 1)).toHaveAttribute('data-starter-tag', 'true');
    await expect(incoming.nth(STARTER_TAG_COUNT)).not.toHaveAttribute('data-starter-tag', 'true');
    await expect.poll(() => p.evaluate(() => localStorage.getItem('iinpublic_actionable_guide_seen_v1'))).toBe('true');
    // After the last starter tag: "Create my tag", then the Tag Guide's examples under their heading.
    const prompt = p.locator('[data-testid="starter-tag-create-prompt"]');
    await expect(prompt).toHaveCount(1);
    // Chips sit side by side in a wrapping row, so the prompt follows the last starter group's row.
    // Polled: the Tag Guide group can land a render after the prompt (failed once under test:all load).
    await expect.poll(() => prompt.evaluate((element) =>
      element.previousElementSibling?.lastElementChild?.getAttribute('data-starter-tag') === 'true'
      && element.nextElementSibling?.getAttribute('data-starter-group') === 'tag-guide')).toBe(true);
    await expect(p.locator('[data-testid="starter-tag-group-heading"][data-starter-group="tag-guide"]')).toHaveText(/Tag Guide/);
    await prompt.locator('[data-testid="starter-tag-create-btn"]').click();
    await expect(p.locator('#talk-editor-form')).toBeVisible();
    await expect(p.locator('input[name="talk-type-radio"][value="tag"]')).toBeChecked();
    await p.locator('#cancel-talk-btn').click();

    await p.locator('.nav-btn[data-view="contacts"]').click();
    await afterNav();
    await expect(p.locator('.starter-practice-contact')).toHaveCount(4);
    await rowToolbarAction(p, p.locator('.starter-practice-contact[data-starter-contact-id="tag-guide"]'), 'contacts-remove-btn');
    await expect(p.locator('.starter-practice-contact')).toHaveCount(3);

    await p.locator('.nav-btn[data-view="talks"]').click();
    await afterNav();
    await expect(p.locator('.talk-list-item[data-role="incoming"]')).toHaveCount(STARTER_TAG_COUNT + 3);

    await reloadAppReady(p);
    await expect(introduction).toHaveCount(0);
    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await openSettingsSection(p, SETTINGS_SECTION.help);
    await expect(p.locator('[data-testid="settings-start-guide-btn"]')).toHaveText('Build my digital you');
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
    await expect(p.locator('.talk-list-item[data-role="incoming"]')).toHaveCount(STARTER_TAG_COUNT + 7);
  });
});
