import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync } from '../../helpers/timing';
import { webBaseURL } from '../../helpers/ports';
import { seedLocalTalkExchange } from '../../helpers/talk-demo-ui';
import { backToSettingsMenu } from '../../helpers/settings-nav';

const WIDTH = 360;

test.describe('Windows on a 360 px wide phone', () => {
  let context: BrowserContext | undefined;
  let page: Page;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: WIDTH, height: 740 }, isMobile: true, hasTouch: true });
    page = await context.newPage();
    await injectIdbClear(page);
    await gotoWebApp(page, `${webBaseURL()}/?native_platform=android`);
    await afterSync();
  });

  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.()).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  const openSettings = async (section: string) => {
    await page.locator('.nav-btn[data-view="settings"]').tap();
    await backToSettingsMenu(page);
    await page.locator(`.settings-jump-menu-item[data-target="settings-section-${section}"]`).tap();
  };

  test('the app opens on the last tab without a frame around it (UI-42)', async () => {
    const contacts = page.locator('.nav-btn[data-view="contacts"]');
    await contacts.tap();
    await expect(contacts).toHaveClass(/active/);
    await afterSync();
    await page.reload();
    await expect(contacts).toHaveClass(/active/, { timeout: 20_000 });
    await expect(page.locator(':focus-visible')).toHaveCount(0);
  });

  test('told by the Android app that it is night, the page has the same colours as when the browser says so (UI-48)', async () => {
    const colours = () => page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return [style.colorScheme, getComputedStyle(document.body).backgroundColor, ...['--accent', '--text-primary', '--bg-subtle', '--border'].map((name) => style.getPropertyValue(name).trim())].join(' ');
    });
    const appSays = (night: boolean) => page.evaluate((night) => {
      (window as any).__iinpublicNight = night;
      window.dispatchEvent(new Event('iinpublic-night-change'));
    }, night);
    const byDay = await colours();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(colours).not.toBe(byDay);
    const atNight = await colours();
    // The WebView keeps saying "day" when Android has turned dark, and the other way round.
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(colours).toBe(byDay);
    await appSays(true);
    await expect.poll(colours).toBe(atNight);
    await page.emulateMedia({ colorScheme: 'dark' });
    await appSays(false);
    await expect.poll(colours).toBe(byDay);
  });

  test('a tap counts while the keyboard still has a word open (BUG-44)', async ({ browserName }) => {
    test.skip(browserName !== 'chromium', 'An open keyboard word can only be made over the Chromium debug connection.');
    // The room above an open keyboard: the field and the box are not on the screen together.
    await page.setViewportSize({ width: WIDTH, height: 440 });
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
    await page.locator('#talk-type').selectOption('flow');
    const question = page.locator('.question-item').first();
    const field = question.locator('.question-text');
    const box = question.locator('.question-reciprocal-tag');
    await question.locator('.question-advanced').evaluate((more) => { (more as HTMLDetailsElement).open = true; });
    await field.tap();
    // A Pinyin keyboard keeps its last word open until the field is left.
    const keyboard = await context!.newCDPSession(page);
    await keyboard.send('Input.imeSetComposition', { text: 'buy', selectionStart: 3, selectionEnd: 3 });
    await box.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expect(field).not.toBeInViewport();
    const top = () => box.evaluate((element) => Math.round(element.getBoundingClientRect().top));
    const before = await top();
    await box.click();
    await expect(box).toBeChecked();
    await expect(field).toHaveValue('buy');
    expect(Math.abs(await top() - before)).toBeLessThan(100);
  });

  test('what I scrolled to stays when the keyboard changes its height (BUG-50)', async () => {
    await page.setViewportSize({ width: WIDTH, height: 440 });
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
    await page.locator('#talk-type').selectOption('flow');
    const question = page.locator('.question-item').first();
    const field = question.locator('.question-text');
    const box = question.locator('.question-reciprocal-tag');
    await question.locator('.question-advanced').evaluate((more) => { (more as HTMLDetailsElement).open = true; });
    await field.tap();
    await expect(page.locator('body')).toHaveClass(/keyboard-open/);
    await box.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expect(field).not.toBeInViewport();
    // The keyboard's word strip goes, and comes back. The page has seen the size before anything is expected of it.
    for (const height of [480, 440]) {
      await page.setViewportSize({ width: WIDTH, height });
      await page.waitForFunction((size) => window.innerHeight === size, height);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await expect(page.locator('body')).toHaveClass(/keyboard-open/);
      await expect(field, `keyboard leaves ${height}px`).not.toBeInViewport({ timeout: 1 });
      await expect(box).toBeInViewport();
    }
    // Still writing in sight of the field: it follows the room.
    await field.scrollIntoViewIfNeeded();
    await expect(field).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: WIDTH, height: 320 });
    await expect(field).toBeInViewport({ ratio: 1 });
  });

  test('the Talk editor fits above a keyboard that only resizes the visual viewport', async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
    await page.locator('#talk-type').selectOption('flow');
    const question = page.locator('.question-item').first();
    const field = question.locator('.question-text');
    await question.locator('.question-advanced').evaluate((more) => { (more as HTMLDetailsElement).open = true; });
    await field.fill('Coffee meetup');

    const shrinkVisibleArea = (height: number) => page.evaluate((visibleHeight) => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, 'height', { configurable: true, value: visibleHeight });
      viewport.dispatchEvent(new Event('resize'));
    }, height);
    const shell = page.locator('.talk-editor-shell');
    const header = page.locator('.talk-editor-header');
    const actions = page.locator('.talk-editor-actions');
    const fits = (height: number) => shell.evaluate((element, visibleHeight) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= visibleHeight;
    }, height);

    // WKWebView leaves the layout viewport full-height and reduces only the visible area.
    await shrinkVisibleArea(440);
    await expect(page.locator('body')).toHaveClass(/keyboard-open/);
    expect(await page.evaluate(() => innerHeight)).toBe(740);
    expect(await fits(440)).toBe(true);
    await expect(header).toBeVisible();
    await expect(actions).toBeVisible();

    await page.setViewportSize({ width: 740, height: 360 });
    await shrinkVisibleArea(120);
    await expect.poll(() => fits(120)).toBe(true);
    await expect(header).toBeHidden();
    await expect(actions).toBeHidden();
    await expect(field).toHaveValue('Coffee meetup');
    const form = page.locator('.talk-editor-form');
    expect(await form.evaluate((element) => element.clientHeight)).toBeGreaterThanOrEqual(44);

    await shrinkVisibleArea(360);
    await expect(header).toBeVisible();
    await expect(actions).toBeVisible();
  });

  test('large text fits the navigation and Talk editor in a narrow tablet window', async () => {
    await page.setViewportSize({ width: 600, height: 740 });
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    const tabs = page.locator('.bottom-nav .nav-btn');
    await expect(tabs).toHaveText(['Places', 'Contacts', 'Talks', 'Me', 'Settings']);
    const talks = page.getByRole('button', { name: 'Talks', exact: true });
    await talks.tap();
    await expect(talks).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.bottom-nav [aria-current="page"]')).toHaveCount(1);
    expect(await tabs.evaluateAll((buttons) => buttons.every((button) => {
      const label = button.querySelector('.nav-label')!.getBoundingClientRect();
      const tab = button.getBoundingClientRect();
      return label.left >= tab.left && label.right <= tab.right && label.bottom <= tab.bottom;
    }))).toBe(true);

    await page.getByRole('button', { name: 'Create talk', exact: true }).tap();
    const editor = page.getByRole('dialog', { name: 'Create a Talk' });
    await expect(editor).toBeVisible();
    const input = editor.locator('#talk-title');
    await input.fill('Larger text');
    expect(await input.evaluate((field) => parseFloat(getComputedStyle(field).fontSize))).toBeGreaterThanOrEqual(32);
    await expect(editor.getByRole('button', { name: 'Close' })).toBeInViewport();
    await expect(editor.getByRole('button', { name: 'Create', exact: true })).toBeInViewport();
  });

  test('a survey that cannot be saved says why on screen', async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
    await page.locator('input[name="talk-type-radio"][value="survey"]').check();
    await page.locator('#talk-title').fill('Farmers market');
    await page.locator('.question-text').first().fill('How often do you go to the farmers market?');
    for (const [index, answer] of ['Every week', 'Once a month'].entries()) {
      const row = page.locator('.answer-item').nth(index);
      await row.locator('.answer-text').fill(answer);
      await row.locator('.answer-next').selectOption('noticed');
    }
    await page.locator('#talk-submit-btn').tap();
    await expect(page.locator('#talk-validation-errors')).toBeInViewport();
    await expect(page.locator('#talk-validation-errors')).toContainText('How often do you go to the farmers market?');
    // Following the advice saves it.
    await page.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
    await page.locator('#talk-submit-btn').tap();
    await expect(page.locator('#talk-editor-modal')).toBeHidden();
    // Its row says what it is.
    await page.locator('.nav-btn[data-view="talks"]').tap();
    await expect(page.locator('#talks-list .talk-type-survey', { hasText: 'Farmers market' }).getByTestId('talk-type-word')).toHaveClass(/is-survey/);
    // It is mine: on the right, its strip on the right edge.
    const mine = page.locator('#talks-list .talk-direction-out.talk-type-survey', { hasText: 'Farmers market' });
    const [card, list] = [(await mine.boundingBox())!, (await page.locator('#talks-list').boundingBox())!];
    expect(card.x - list.x).toBeGreaterThan(list.x + list.width - card.x - card.width + 15);
    expect(await mine.evaluate((row) => getComputedStyle(row, '::before').right)).toBe('0px');
  });

  test('Settings: pages stay inside the screen, and what belongs together is in one row', async () => {
    const oneRow = (selector: string) => page.locator(selector).evaluateAll((elements) =>
      new Set(elements.map((element) => Math.round(element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2))).size);
    for (const [section, shown] of [
      ['distance-home', '#settings-nearby-privacy-mode'], ['quiet', '#settings-quiet-start'], ['profile', '#settings-remove-photo-btn'],
      ['languages', '#settings-my-languages'], ['content-filters', '.settings-type-row'],
    ] as const) {
      await openSettings(section);
      await expect(page.locator(shown)).toBeVisible();
      const tooWide = await page.evaluate(({ width, id }) => Array.from(document.querySelectorAll<HTMLElement>(`#settings-section-${id} *`))
        .filter((element) => element.getClientRects().length && element.tagName !== 'OPTION' && !element.classList.contains('visually-hidden') && element.getBoundingClientRect().right > width)
        .map((element) => `${element.tagName}#${element.id} ${Math.round(element.getBoundingClientRect().right)}`), { width: WIDTH, id: section });
      expect(tooWide, section).toEqual([]);
      if (section === 'quiet') expect(await oneRow('.settings-quiet-times > *')).toBe(1);
      if (section === 'profile') {
        expect(await oneRow('.settings-headshot-row > *')).toBe(1);
        const cut = await page.locator('.settings-headshot-row > .btn').evaluateAll((buttons) => buttons.filter((button) => button.scrollWidth > button.clientWidth + 1).map((button) => button.textContent));
        expect(cut, 'whole words on the photo buttons').toEqual([]);
        expect((await page.locator('#settings-section-profile').innerText()).match(/profile/gi)).toHaveLength(1);
      }
      if (section === 'content-filters') {
        expect(await oneRow('.settings-type-row > label')).toBe(1);
        expect(await page.locator('.settings-talk-filter-type').evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value))).toEqual(['tag', 'flow', 'survey', 'route']);
      }
    }
  });

  test('Settings: a page opens at its top, and ‹ returns to the same place in the menu', async () => {
    const scroller = page.locator('#settings-view .view-content');
    const top = () => scroller.evaluate((element) => Math.round(element.scrollTop));
    await openSettings('help'); // the last entry: the menu is scrolled down to reach it
    await expect(page.locator('#settings-section-help')).toBeVisible();
    await expect.poll(top).toBe(0);
    await page.locator('#back-to-settings-menu').tap();
    await expect(page.locator('.settings-jump-menu-item[data-target="settings-section-help"]')).toBeInViewport();
    expect(await top()).toBeGreaterThan(0);
  });

  test('Edit Profile: a question and its answer can be typed', async () => {
    await openSettings('profile');
    await page.locator('#settings-edit-profile-btn').tap();
    for (const field of ['.profile-question-input', '.profile-answer-input']) {
      const box = await page.locator(field).first().boundingBox();
      expect(box!.width).toBeGreaterThan(200);
    }
  });

  test('Talk types look different: a Flow, a Survey and a Route each have their own look', async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
    const look = (type: string) => page.locator(`.talk-type-option.talk-type-${type}`).evaluate((option) => {
      const style = getComputedStyle(option);
      return [style.borderTopStyle, style.borderTopWidth, style.borderTopRightRadius, getComputedStyle(option, '::after').getPropertyValue('-webkit-mask-image')];
    });
    const [tag, flow, survey, route] = await Promise.all(['tag', 'flow', 'survey', 'route'].map(look));
    expect(new Set([tag, flow, survey, route].map(([, , , strip]) => strip)).size).toBe(4);
    expect(survey[0]).toBe('dashed');
    expect(parseFloat(route[1])).toBeGreaterThan(parseFloat(flow[1]));
    await page.locator('#close-talk-editor-btn').tap();
  });

  test('Talk editor: an answer can be typed, and no internal id is shown', async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
    await page.locator('input[name="talk-type-radio"][value="flow"]').check();
    expect((await page.locator('.answer-text').first().boundingBox())!.width).toBeGreaterThan(140);
    await page.locator('input[name="talk-type-radio"][value="route"]').check();
    expect((await page.locator('.route-answer-text').first().boundingBox())!.width).toBeGreaterThan(110);
    await expect(page.locator('#route-editor')).not.toContainText('q_0');
    await page.locator('#close-talk-editor-btn').tap();
  });

  test('a pair tag looks different from a tag', async () => {
    const createTag = async (title: string, role?: string) => {
      await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
      await page.locator('#talk-title').fill(title);
      if (role) {
        await page.locator('#tag-pair-checkbox').check();
        await page.locator('#talk-answer').fill(role);
      }
      await page.locator('#talk-submit-btn').tap();
      await expect(page.locator('#talk-editor-modal')).toBeHidden();
    };
    await createTag('buy bikes', 'sell bikes');
    await createTag('Astronomy');
    await page.locator('.nav-btn[data-view="talks"]').tap();
    const pair = page.locator('#talks-list .talk-tag-out', { hasText: 'sell bikes' });
    // The question is on the left half, my answer on the right one; both halves are equally wide.
    const [question, answer] = [pair.locator('.pair-half.is-question'), pair.locator('.pair-half.is-answer')];
    await expect(question).toHaveText('buy bikes?');
    await expect(answer).toHaveText('sell bikes');
    const [left, right] = [(await question.boundingBox())!, (await answer.boundingBox())!];
    expect(left.x + left.width).toBeCloseTo(right.x, 0);
    expect(left.width).toBeCloseTo(right.width, 0);
    const tag = page.locator('#talks-list .talk-tag-out', { hasText: 'Astronomy' });
    await expect(pair).toHaveCSS('border-top-style', 'double');
    await expect(tag).toHaveCSS('border-top-style', 'solid');
    // Both are mine: they end at the right edge.
    const list = (await page.locator('#talks-list').boundingBox())!;
    const flow = (await page.locator('#talks-list .talk-tag-chip-flow').filter({ hasText: 'Astronomy' }).boundingBox())!;
    const box = (await tag.boundingBox())!;
    expect(box.x).toBeGreaterThan(list.x + 20);
    // However long the title, the ✕ stays at the top right.
    await createTag('National parks and other places far away');
    const long = page.locator('#talks-list .talk-tag-out', { hasText: 'National parks' });
    const [row, cross] = [(await long.boundingBox())!, (await long.getByTestId('talk-row-pass').boundingBox())!];
    expect(cross.y - row.y).toBeLessThan(20);
    expect(row.x + row.width - cross.x - cross.width).toBeLessThan(20);
    expect((await page.locator('#talks-list .talk-tag-out').evaluateAll((chips) => Math.max(...chips.map((chip) => chip.getBoundingClientRect().right))))).toBeCloseTo(flow.x + flow.width, 0);
  });

  test('Statistics and results: every figure is on the screen', async () => {
    const talkId = 'stats-layout-talk-with-a-rather-long-title-that-has-to-be-cut';
    for (const [index, outcome] of (['match', 'match', 'mismatch'] as const).entries()) {
      await seedLocalTalkExchange(page, talkId, {
        responderId: `Somebody with a long name ${index}`, outcome, talkType: 'flow', region: 'San Francisco Bay Area, California',
        answers: [{ questionId: 'q1', answerId: 'a', answerText: 'Yes, that works for me' }, { questionId: 'q2', answerId: 'b', answerText: 'No' }],
      });
    }
    // Cut off: a cell or label past the edge of its box, or the box past the edge of the screen.
    const cutOff = (root: string) => page.locator(root).evaluate((body, width) => Array.from(body.querySelectorAll<HTMLElement>('td:not(:first-child), th:not(:first-child), .stats-card *, .stats-section, .stats-bar-row b, button, select'))
      .filter((element) => element.getClientRects().length)
      .filter((element) => {
        const right = (element.closest('.stats-card, .stats-section') ?? body).getBoundingClientRect().right;
        return element.getBoundingClientRect().right > Math.min(width, right) + 1 || element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0;
      })
      .map((element) => `${element.tagName} ${element.textContent?.trim()}`), WIDTH);
    await page.locator('.nav-btn[data-view="talks"]').tap();
    await page.evaluate(() => document.getElementById('talks-statistics-btn')!.click());
    await expect(page.getByTestId('stats-talk-row')).toHaveCount(1);
    expect(await cutOff('#statistics-content')).toEqual([]);
    await page.getByTestId('stats-talk-row').tap();
    await expect(page.locator('#survey-stats-body .survey-answer-bar').first()).toBeVisible();
    expect(await cutOff('#survey-stats-body')).toEqual([]);
  });

  test('dark mode: the Filters button can be read', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('.nav-btn[data-view="talks"]').tap();
    const [text, background] = await page.locator('[data-testid="talks-filter-toggle"]').evaluate((button) => {
      const lightness = (color: string) => color.match(/\d+/g)!.slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3;
      const style = getComputedStyle(button);
      return [lightness(style.color), lightness(style.backgroundColor)];
    });
    expect(text - background).toBeGreaterThan(120);
    // Every color scheme: the text colors are light in the dark ("Matched with: …" was not, 2026-12-23).
    for (const scheme of ['goldenHour', 'plainWhite', 'tropicalForest', 'snowMountain', 'beachSunset']) {
      const dark = await page.evaluate((name) => {
        const probe = document.createElement('div');
        probe.dataset.colorScheme = name;
        document.body.append(probe);
        const light = ['--accent-text', '--incoming-text', '--success-text', '--title-out', '--title-in'].filter((token) => {
          probe.style.color = `var(${token})`;
          return getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3 < 110;
        });
        probe.remove();
        return light;
      }, scheme);
      expect(dark, scheme).toEqual([]);
    }
  });

  test('Appearance: the background and Classic text are shown at once and after a restart', async () => {
    const root = page.locator('html');
    const title = () => page.evaluate(() => {
      const probe = document.createElement('div');
      probe.className = 'talk-direction-out';
      probe.innerHTML = '<span class="talk-item-title">Title</span>';
      document.body.append(probe);
      const [colored, plain] = [probe.firstElementChild!, document.body].map((element) => getComputedStyle(element).color);
      probe.remove();
      return colored === plain ? 'plain' : 'colored';
    });
    // A new user starts with colored text.
    expect(await title()).toBe('colored');
    await openSettings('appearance');
    await expect(page.getByTestId('settings-text-color').locator('input')).toBeChecked();
    await page.getByTestId('settings-text-classic').tap();
    await page.locator('input[value="plainWhite"]').check();
    await expect(root).toHaveAttribute('data-text-color', 'classic');
    await expect(root).toHaveAttribute('data-color-scheme', 'plainWhite');
    expect(await title()).toBe('plain');
    await afterSync();
    await page.reload();
    // Set before the app itself starts, so the first picture is already right.
    await expect(root).toHaveAttribute('data-text-color', 'classic', { timeout: 2_000 });
    await expect(root).toHaveAttribute('data-color-scheme', 'plainWhite');
    await expect(page.locator('.nav-btn[data-view="settings"]')).toBeVisible();
    await openSettings('appearance');
    await expect(page.getByTestId('settings-text-classic').locator('input')).toBeChecked();
    await page.getByTestId('settings-text-color').tap();
    expect(await title()).toBe('colored');
  });
});
