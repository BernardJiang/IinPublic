import { expect, type Page } from '@playwright/test';

/** The app's content service runs in its node (the page is the node's client). */
function contentInNode(page: Page): Promise<boolean> {
  return page.evaluate(() => Boolean((window as any).__iinpublic_peer_host?.()?.inNode));
}
export async function prepareUnattendedAttachment(alice: Page, bob: Page): Promise<{ cid: string; text: string }> {
  expect(await contentInNode(alice), 'Alice\'s app must use its node\'s content service').toBe(true);
  expect(await contentInNode(bob), 'Bob\'s app must use its node\'s content service').toBe(true);

  const text = `a public file from Alice ${Date.now()}`;
  const cid = await alice.evaluate(async (body) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const attachment = await app.contentNodeService.publishAttachmentBytes({
      talkId: 'unattended-attachment',
      attachment: { cid: 'pending', name: 'note.txt', mimeType: 'text/plain', sizeBytes: body.length, enc: 'none' },
      bytes: body,
      publicOptIn: true,
    });
    return String(attachment.cid);
  }, text);
  expect(cid).toMatch(/^bafk/);
  expect(await bob.evaluate(async (wanted) => {
    const bytes = await (window as any).__iinpublic_app.getApp().contentNodeService.readLocalBlock(wanted).catch(() => null);
    return bytes?.length ?? 0;
  }, cid), 'Bob should not already hold the file').toBe(0);
  const status = await alice.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.contentNodeService?.host?.({ name: 'content.status' }));
  console.log(`[attachment] Alice's node: ${JSON.stringify(status)}`);
  return { cid, text };
}

export async function fetchUnattendedAttachment(bob: Page, { cid, text }: { cid: string; text: string }): Promise<{ closedToFetchedMs: number }> {
  const closedAt = Date.now();
  let fetched = '';
  await expect.poll(async () => {
    fetched = await bob.evaluate(async (wanted) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      const bytes = await app.contentNodeService.fetchAttachmentBytes({ cid: wanted, enc: 'none' }).catch(() => null);
      return bytes ? new TextDecoder().decode(bytes) : '';
    }, cid);
    return fetched;
  }, { timeout: 240_000, intervals: [2_000], message: `Bob's node never fetched ${cid} from Alice's node` }).toBe(text);
  const timings = { closedToFetchedMs: Date.now() - closedAt };
  const bobStatus = await bob.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.contentNodeService?.host?.({ name: 'content.status' }));
  console.log(`[attachment] ${JSON.stringify(timings)} Bob's node: ${JSON.stringify(bobStatus)}`);
  return timings;
}
