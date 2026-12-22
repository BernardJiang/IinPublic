import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import { gunBaseURL } from './ports';
import { TECHSUPPORT_ROOT_USER_ID } from '../../../src/shared/techsupport';
import { E2E_ASSERT_TIMEOUT_MS } from './timing';

async function fetchMembersFromNode(roomId: string): Promise<Array<{ userId?: string }> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_500);
  try {
    const res = await fetch(`${gunBaseURL()}/api/chatrooms/${encodeURIComponent(roomId)}/members`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as unknown;
    return Array.isArray(rows) ? (rows as Array<{ userId?: string }>) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Gun members API — peers visible before register-receivers. */
export async function waitForChatroomMemberCountViaApi(
  page: Page,
  minPeersExcludingSelf: number,
  timeoutMs = E2E_ASSERT_TIMEOUT_MS,
): Promise<void> {
  const me = await page.evaluate(() =>
    String(
      (window as unknown as { __iinpublic_app?: { getApp: () => { currentUser?: { id: string } } } })
        .__iinpublic_app?.getApp?.()?.currentUser?.id || '',
    ),
  );
  // Re-read the room on EVERY poll tick, not once up front: the chatroom UI can already be showing a
  // room's detail view while the service's "current room" still says the previous one (the join
  // is async and updates it a moment later). Sampling once froze the poll on the wrong room —
  // e.g. 'global' for a user who had just entered a city room — and it then watched a room the
  // peers were never in for the whole timeout (cold-server failure of 05-taxi-local-chatroom-match).
  const currentRoomId = () =>
    page.evaluate(() =>
      String(
        (
          window as unknown as {
            __iinpublic_app?: { getApp: () => { chatroomService?: { getCurrentChatroomId: () => string } } };
          }
        ).__iinpublic_app?.getApp?.()?.chatroomService?.getCurrentChatroomId?.() || 'global',
      ),
    );
  await expect
    .poll(
      async () => {
        const roomId = await currentRoomId();
        const rows = await fetchMembersFromNode(roomId);
        const count = Array.isArray(rows)
          ? rows.filter((r) => r.userId && r.userId !== me && r.userId !== TECHSUPPORT_ROOT_USER_ID).length
          : 0;
        if (count >= minPeersExcludingSelf) return 'ok';
        const localCount = await page.evaluate(async ({ room, self, techSupportId }) => {
          const app = (window as unknown as { __iinpublic_app?: { getApp: () => any } }).__iinpublic_app?.getApp?.();
          // Nearby and Places use this device's personal list. Their shared roster
          // can be empty even after the peer host has found a receiver.
          const personal = room === 'nearby-v3' || room.startsWith('place_');
          const ids: string[] = personal
            ? (app?.uiManager?.getCurrentChatroomMembers?.() ?? []).map((member: { userId: string }) => member.userId)
            : (await app?.chatroomService?.getActiveMembers?.(room)) ?? [];
          return new Set(ids.filter((id) => id && id !== self && id !== techSupportId)).size;
        }, { room: roomId, self: me, techSupportId: TECHSUPPORT_ROOT_USER_ID });
        return localCount >= minPeersExcludingSelf ? 'ok' : String(Math.max(count, localCount));
      },
      { timeout: timeoutMs, intervals: [100, 200, 400] },
    )
    .toBe('ok');
}

/** Invoke the app broadcast path directly when the audience-preview UI does not open in time. */
export async function deliverBroadcastViaAppPath(
  page: Page,
  opts?: { minReceivers?: number; receiverUsers?: Array<{ userId: string; stageName?: string }>; talkIds?: readonly string[] },
): Promise<{ talksSent: number; receivers: number }> {
  const minReceivers = opts?.minReceivers ?? 1;
  const receiverUsers = opts?.receiverUsers;
  const result = await page.evaluate(
    async ({ minRecv, receivers, requestedTalkIds }) => {
      const app = (window as unknown as { __iinpublic_app?: { getApp: () => any } }).__iinpublic_app?.getApp?.();
      if (!app?.deliverPendingBroadcastTalksForE2e) {
        throw new Error('deliverPendingBroadcastTalksForE2e unavailable');
      }
      const timeout = new Promise<{ talksSent: number; receivers: number }>((_, reject) => {
        window.setTimeout(() => reject(new Error('deliverPendingBroadcastTalksForE2e timed out')), 45_000);
      });
      return Promise.race([
        app.deliverPendingBroadcastTalksForE2e(minRecv, {
          skipDeliveryAcks: true,
          ...(Array.isArray(receivers) ? { receiverUsers: receivers } : {}),
          ...(Array.isArray(requestedTalkIds) ? { talkIds: requestedTalkIds } : {}),
        }),
        timeout,
      ]);
    },
    { minRecv: minReceivers, receivers: receiverUsers, requestedTalkIds: opts?.talkIds ? [...opts.talkIds] : undefined },
  );
  if (opts?.talkIds) console.log('[broadcast-scope]', JSON.stringify({ selected: opts.talkIds, ...result }));
  return result;
}

/** @deprecated use deliverBroadcastViaAppPath. */
export const deliverBroadcastViaRegisterApi = deliverBroadcastViaAppPath;
