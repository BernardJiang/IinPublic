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

test('a rename made while my own record is still being read is kept (BUG-43)', async ({ browser }) => {
  await clearGunForStage1Spec();
  const context = await browser.newContext();
  const page = await context.newPage();
  const name = () => page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.stageName);
  // What the others see: the hub's public record.
  const nameAtHub = (id: string) => page.evaluate(async (userId) => {
    const base = (window as any).__iinpublic_app.getApp().getBackendApiBase();
    return (await (await fetch(`${base}/api/users/${encodeURIComponent(userId)}`, { cache: 'no-store' })).json()).stageName;
  }, id);
  try {
    await injectIdbClear(page);
    await page.goto(webBaseURL());
    await expect.poll(() => page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.initialized)).toBe(true);
    const id = await page.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id as string);

    // Opened again, on a slow phone: my record is read now and arrives when the test says so.
    await page.addInitScript(() => {
      let exposed: any;
      Object.defineProperty(window, '__iinpublic_app', {
        configurable: true,
        get: () => exposed,
        set: (value) => {
          exposed = value;
          const users = value.getApp().userService;
          const read = users.getUser.bind(users);
          let first = true;
          users.getUser = async (userId: string) => {
            const record = await read(userId);
            if (!first) return record;
            first = false;
            await new Promise<void>((resolve) => { (window as any).__recordArrives = resolve; });
            return record;
          };
        },
      });
    });
    await page.reload();
    await page.waitForFunction(() => typeof (window as any).__recordArrives === 'function');
    await page.locator('.nav-btn[data-view="settings"]').click();
    await openSettingsSection(page, SETTINGS_SECTION.profile);
    const input = page.locator('#settings-stage-name-input');
    await input.fill('Jerry');
    await input.blur();
    await expect.poll(name).toBe('Jerry');
    await expect.poll(() => nameAtHub(id)).toBe('Jerry');

    await page.evaluate(() => (window as any).__recordArrives());
    await page.waitForTimeout(1_000);
    expect(await name(), 'the record from before the rename does not bring the old name back').toBe('Jerry');
    await expect(input).toHaveValue('Jerry');

    // Settings is drawn again from the background while a second name is half typed.
    await input.click();
    await input.press('End');
    await input.pressSequentially(' Lee');
    await page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      app.uiManager.adoptSessionUser(app.currentUser);
    });
    await page.waitForTimeout(500);
    expect(await name(), 'half a name is not saved').toBe('Jerry');
    await expect(input).toHaveValue('Jerry Lee');
    await expect(input).toBeFocused();
    await input.blur();
    await expect.poll(name).toBe('Jerry Lee');
    await expect.poll(() => nameAtHub(id)).toBe('Jerry Lee');
    await expect(page.locator('#header-user-info [data-testid="user-stage-name"]')).toHaveText('Jerry Lee');
  } finally {
    await context.close();
    await clearGunForStage1Spec();
  }
});
