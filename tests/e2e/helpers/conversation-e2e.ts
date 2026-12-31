import { expect, type Page } from '@playwright/test';
import { gunBaseURL } from './ports';

type ConversationSnapshot = {
  conversationId?: string;
  otherUserId?: string;
  otherUserName?: string;
  talkId?: string;
  transportMode?: string;
};

async function fetchLocalUserConversations(page: Page, userId: string): Promise<ConversationSnapshot[]> {
  return page.evaluate(async (uid) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const localRaw = JSON.stringify(((window as any).__iinpublic_collection?.('myConversations') ?? {}));
    const localMap = localRaw ? JSON.parse(localRaw) : {};
    const localItems = Object.entries(localMap).map(([conversationId, value]) => ({
      ...(value as any),
      conversationId,
    }));

    const snapshot =
      typeof app?.conversationService?.getUserConversationsSnapshot === 'function'
        ? await app.conversationService.getUserConversationsSnapshot(uid)
        : [];

    const merged = new Map<string, any>();
    for (const conv of [...localItems, ...snapshot]) {
      const cid = conv?.conversationId;
      if (!cid || !conv?.otherUserId) continue;
      merged.set(cid, { ...merged.get(cid), ...conv });
    }
    return Array.from(merged.values());
  }, userId);
}

export async function fetchUserConversations(
  page: Page,
  userId: string,
): Promise<ConversationSnapshot[]> {
  const local = await fetchLocalUserConversations(page, userId).catch(() => []);
  if (local.length > 0) return local;

  const res = await page.request.get(
    `${gunBaseURL()}/api/test/user-conversations/${encodeURIComponent(userId)}`,
  );
  if (!res.ok()) return [];
  const body = (await res.json()) as { conversations?: ConversationSnapshot[] };
  return body.conversations ?? [];
}

export async function getConversationIdBetween(
  page: Page,
  userId: string,
  otherUserId: string,
  timeoutMs = 30_000,
): Promise<string> {
  let conversationId = '';
  await expect
    .poll(async () => {
      const hit = (await fetchUserConversations(page, userId)).find((c) => c?.otherUserId === otherUserId);
      conversationId = hit?.conversationId ?? '';
      return conversationId;
    }, { timeout: timeoutMs, message: `conversation id between ${userId} and ${otherUserId}` })
    .not.toBe('');
  return conversationId;
}

/** Durable match check via local/Gun conversations, with legacy REST fallback. */
export async function waitForServerConversationBetween(
  page: Page,
  userId: string,
  otherUserId: string,
  timeoutMs = 120_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const list = await fetchUserConversations(page, userId);
        return list.some((c) => c?.otherUserId === otherUserId);
      },
      { timeout: timeoutMs, message: `conversation between ${userId} and ${otherUserId}` },
    )
    .toBe(true);
}

/** Open Me conversation overlay once the pair-local conversation exists. */
export async function openConversationViaServer(
  page: Page,
  userId: string,
  otherUserName: string,
  otherUserId: string,
): Promise<void> {
  await waitForServerConversationBetween(page, userId, otherUserId);
  const conversationId = await getConversationIdBetween(page, userId, otherUserId);
  await page.evaluate(
    ({ cid, name, oid }) => {
      const ui = (window as any).__iinpublic_app?.getApp?.()?.uiManager;
      const raw = JSON.stringify(((window as any).__iinpublic_collection?.('myConversations') ?? {}));
      const conversations = raw ? JSON.parse(raw) : {};
      conversations[cid] = {
        ...(conversations[cid] || {}),
        otherUserId: oid,
        otherUserName: name,
      };
      localStorage.setItem('myConversations', JSON.stringify(conversations));
      ui?.showConversationDetail?.(cid);
    },
    { cid: conversationId, name: otherUserName, oid: otherUserId },
  );
  await expect(page.locator('#conversation-detail-overlay')).toBeVisible({ timeout: 20_000 });
}

/**
 * On a phone the field's keyboard opens and moves Send. A script presses and releases as two events, and
 * they can hit different things while it moves (a PH-1 busy with 60 tags lost one, 2026-12-26). A finger's tap is one
 * event (24 of 24 arrived on that phone, also while the keyboard opened).
 */
async function sendHasStoppedMoving(page: Page): Promise<void> {
  if (new URL(page.url()).searchParams.get('native_platform') !== 'android') return;
  await page.evaluate(async () => {
    const top = () => Math.round(document.getElementById('send-conversation-message')?.getBoundingClientRect().top ?? 0);
    const started = Date.now();
    for (let last = top(), since = Date.now(); Date.now() - since < 500 && Date.now() - started < 5_000;) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (top() !== last) { last = top(); since = Date.now(); }
    }
  });
}

/**
 * Writes to the person whose page is open, the one way there is: the "Direct messages" row opens
 * the chat, the message is sent there and shows there. Leaves the chat open unless `back`.
 */
export async function messageFromPersonPage(page: Page, text: string, options: { back?: boolean; timeoutMs?: number } = {}): Promise<void> {
  const timeout = options.timeoutMs ?? 30_000;
  await page.locator('#peer-detail-overlay [data-testid="dm-thread-entry"]').click();
  await expect(page.locator('#conversation-detail-overlay')).toBeVisible({ timeout });
  await page.locator('#conversation-message-input').fill(text);
  await sendHasStoppedMoving(page);
  await page.locator('#send-conversation-message').click();
  await expect(page.locator('#conversation-messages .message-text').filter({ hasText: text }).first()).toBeVisible({ timeout })
    .catch(async (error: Error) => {
      const left = await page.locator('#conversation-message-input').inputValue().catch(() => '(no field)');
      throw new Error(`The message does not show; in the field stands "${left}" (if it is the message, Send was never pressed).\n${error.message}`);
    });
  if (!options.back) return;
  await page.locator('#back-from-conversation').click();
  await expect(page.locator('#conversation-detail-overlay')).toBeHidden();
}

/** At least one whole line of the newest message stands above the field. (The newest, not mine: TechSupport answers by itself.) */
export const newestMessageInSight = (page: Page): Promise<boolean> => page.evaluate(() => {
  const list = document.getElementById('conversation-messages')!;
  const text = [...list.querySelectorAll<HTMLElement>('.message-text')].at(-1);
  if (!text) return false;
  const [room, box] = [list.getBoundingClientRect(), text.getBoundingClientRect()];
  return box.bottom <= room.bottom + 1 && box.bottom - Math.max(box.top, room.top) >= Math.min(box.height, parseFloat(getComputedStyle(text).fontSize) * 1.1);
});
