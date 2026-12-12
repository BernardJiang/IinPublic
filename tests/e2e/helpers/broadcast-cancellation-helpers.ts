import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from './fixtures';
import { afterNav, afterSync, E2E_ASSERT_TIMEOUT_MS } from './timing';
import { gunBaseURL, isDirectTalkDeliveryE2e } from './ports';
import { submitTalkEditorAndWaitForOut } from './talk-demo-ui';
import { ensureChatroomList } from './chatroom-nav';
import { openTalkEditor } from './open-talk-editor';

const noCacheHeaders = { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } as const;

export async function getCurrentUserId(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id ?? '');
}

export async function incomingClustersIncludeTitleSubstring(
  request: APIRequestContext,
  uid: string,
  needleSubstring: string,
): Promise<boolean> {
  if (isDirectTalkDeliveryE2e()) {
    return false;
  }
  const r = await request.get(`${gunBaseURL()}/api/users/${encodeURIComponent(uid)}/incoming-talks`, {
    headers: noCacheHeaders,
  });
  if (!r.ok()) return false;
  const clusters: any = await r.json();
  const needle = needleSubstring.toLowerCase();

  if (Array.isArray(clusters)) {
    for (const c of clusters) {
      if (String(c?.title || '').toLowerCase().includes(needle)) return true;
    }
  }

  if (Array.isArray(clusters)) {
    for (const c of clusters) {
      const talkIds = c?.talkIds;
      if (!talkIds || typeof talkIds !== 'object' || Array.isArray(talkIds)) continue;
      const ids = Object.keys(talkIds).filter((k) => !k.startsWith('_'));
      for (const id of ids) {
        const tr = await request.get(`${gunBaseURL()}/api/talks/${encodeURIComponent(id)}`, { headers: noCacheHeaders });
        if (!tr.ok()) continue;
        const td = await tr.json();
        if (String(td?.title || '').toLowerCase().includes(needle)) return true;
      }
    }
  }

  return false;
}

export async function createSimpleFlowTalk(
  page: Page,
  title: string,
  matchAnswer = 'Yes',
  ignoreAnswer = 'No',
  options?: {
    isPublic?: boolean;
    timeoutMs?: number;
    questionText?: string;
    /** A file attached in the editor (shared with whoever matches, REQ-IPFS-04). */
    attachment?: { name: string; mimeType: string; buffer: Buffer };
  },
): Promise<void> {
  await page.click('.nav-btn[data-view="talks"]');
  await afterSync();
  await openTalkEditor(page);
  await page.waitForSelector('#talk-editor-form');
  await page.fill('#talk-title', title);
  await page.selectOption('#talk-type', 'flow');

  const q = page.locator('.question-item').first();
  await q.locator('.question-text').fill(options?.questionText ?? `Want a partner? ${title}`);
  await q.locator('.answer-item').nth(0).locator('.answer-text').fill(matchAnswer);
  await q.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
  await q.locator('.answer-item').nth(1).locator('.answer-text').fill(ignoreAnswer);
  await q.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');

  const sendToChatroomCheck = page.locator('#talk-send-to-chatroom');
  if (options?.isPublic !== undefined) {
    const wanted = options.isPublic;
    // On a phone the tap can land while the on-screen keyboard from the answer fields is still
    // moving the layout, and the box keeps its state (PH-1, native-app/38). Then set it the way
    // the click would and fire the change event the editor listens to.
    await sendToChatroomCheck.setChecked(wanted, { timeout: 5_000 }).catch(() => sendToChatroomCheck.evaluate((element, checked) => {
      const box = element as HTMLInputElement;
      box.checked = checked;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }, wanted));
    await expect(sendToChatroomCheck).toBeChecked({ checked: wanted });
  }

  if (options?.attachment) {
    // Read when the form is submitted (talk-form-processor), which publishes it to the node. Set
    // in the page (a DataTransfer), not with setInputFiles: that needs a local file path the
    // browser can open, which a phone's WebView behind CDP does not have.
    await page.evaluate(({ name, mimeType, base64 }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const input = document.getElementById('talk-attachment-input') as HTMLInputElement;
      const files = new DataTransfer();
      files.items.add(new File([bytes], name, { type: mimeType }));
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, { name: options.attachment.name, mimeType: options.attachment.mimeType, base64: options.attachment.buffer.toString('base64') });
  }

  await submitTalkEditorAndWaitForOut(page, title, options?.timeoutMs);
  if (options?.isPublic === false) {
    // Held so the caller decides when it goes out: the app's e2e delivery hook makes it public
    // when it sends (OPEN-112; same registry as talk-demo-ui's editor helpers).
    await page.evaluate((expectedTitle) => {
      const mine = ((window as any).__iinpublic_collection?.('myTalks') ?? {}) as Record<string, any>;
      const id = Object.keys(mine).find((key) => mine[key]?.role === 'created' && mine[key]?.title === expectedTitle);
      if (!id) return;
      const w = window as unknown as { __e2eHeldTalkIds?: string[] };
      w.__e2eHeldTalkIds = [...(w.__e2eHeldTalkIds ?? []), id];
    }, title);
  }
}

export async function goToChatrooms(page: Page): Promise<void> {
  await ensureChatroomList(page);
  await afterNav();
  await afterSync();
}

export async function waitForBroadcastBulkAckMinSent(
  page: Page,
  expected: { receivers: number; minSent: number },
  timeout = E2E_ASSERT_TIMEOUT_MS,
): Promise<void> {
  const loc = page.locator('[data-testid="broadcast-bulk-ack"]');
  await expect
    .poll(
      async () => {
        const sentStr = await loc.getAttribute('data-broadcast-talks-sent');
        const recvStr = await loc.getAttribute('data-broadcast-receivers');
        const sent = sentStr ? Number(sentStr) : 0;
        const recv = recvStr ? Number(recvStr) : 0;
        return recv >= expected.receivers && sent >= expected.minSent;
      },
      { timeout, intervals: [200, 400, 800], message: 'waiting for broadcast completion attributes' },
    )
    .toBe(true);
}
