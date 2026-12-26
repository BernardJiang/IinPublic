import { readFile } from 'node:fs/promises';
import { chromium, expect, test, type Page } from '@playwright/test';
import { WEBRTC_CHROMIUM_ARGS } from '../helpers/webrtc-chromium';
import { matchIntoConversation } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath } from './phone-path-helpers';

async function exchangeFile(sender: Page, receiver: Page, name: string): Promise<void> {
  const bytes = Buffer.from('File shared over a matched conversation: ' + name + '\n你好');
  await sender.locator('#conversation-attach-input').setInputFiles({ name, mimeType: 'text/plain', buffer: bytes });
  const file = receiver.getByTestId('ipfs-attachment').filter({ hasText: name });
  await expect(file).toHaveCount(1, { timeout: 60_000 });
  await expect(file).toHaveAttribute('data-local-ready', '1', { timeout: 60_000 });
  await file.click();
  await expect(receiver.getByTestId('leave-app-modal')).toContainText(name);
  const [download] = await Promise.all([
    receiver.waitForEvent('download'),
    receiver.getByTestId('leave-app-open').click(),
  ]);
  expect(download.suggestedFilename()).toBe(name);
  expect(await readFile(await download.path())).toEqual(bytes);
}

test('a browser and a phone node each receive the other’s file', async ({ browser, request }) => {
  test.setTimeout(300_000);
  await resetPhonePath(request);
  const phoneBrowser = await chromium.launch({
    headless: process.env.PW_HEADED !== '1',
    args: WEBRTC_CHROMIUM_ARGS,
  });
  // A native save picker cannot be driven by Playwright. Exercise the app's browser download path.
  const initScript = () => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  let phone: Awaited<ReturnType<typeof openUser>> | undefined;
  let web: Awaited<ReturnType<typeof openUser>> | undefined;
  try {
    phone = await openUser(phoneBrowser, 'Phone', 'phoneA', { initScript });
    web = await openUser(browser, 'Web', 'hub', { initScript });
    await matchIntoConversation(
      { id: phone.label, runtime: 'browser', page: phone.page },
      { id: web.label, runtime: 'browser', page: web.page },
    );
    await exchangeFile(web.page, phone.page, 'browser-note.txt');
    await exchangeFile(phone.page, web.page, 'phone-note.txt');
  } finally {
    await closeUsers(phone, web);
    await phoneBrowser.close();
  }
});
