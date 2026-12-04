import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webBaseURL } from '../../helpers/ports';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';

test('a rename made while startup is still joining a room is saved', async ({ browser }) => {
  await clearGunForStage1Spec();
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await injectIdbClear(page);
    await page.addInitScript(() => {
      let exposed: any;
      Object.defineProperty(window, '__iinpublic_app', {
        configurable: true,
        get: () => exposed,
        set: (value) => {
          exposed = value;
          const app = value.getApp();
          const join = app.initializeChatrooms.bind(app);
          app.initializeChatrooms = async () => {
            await new Promise<void>((resolve) => { (window as any).__releaseRoomJoin = resolve; });
            return join();
          };
        },
      });
    });
    await page.goto(webBaseURL());
    await page.locator('.nav-btn[data-view="settings"]').click();
    await openSettingsSection(page, SETTINGS_SECTION.profile);
    const input = page.locator('#settings-stage-name-input');
    await input.fill('Early Rename');
    await input.blur();
    await expect.poll(() => page.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser?.stageName)).toBe('Early Rename');
    await page.waitForFunction(() => typeof (window as any).__releaseRoomJoin === 'function');
    await page.evaluate(() => (window as any).__releaseRoomJoin());
    await expect.poll(() => page.evaluate(() => (window as any).__iinpublic_app.getApp().initialized)).toBe(true);
    await page.reload();
    await expect.poll(() => page.evaluate(() => (window as any).__iinpublic_app?.getApp().currentUser?.stageName)).toBe('Early Rename');
  } finally {
    await context.close();
    await clearGunForStage1Spec();
  }
});
