import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import { isDirectTalkDeliveryE2e } from './ports';
import { deliverBroadcastViaAppPath, waitForChatroomMemberCountViaApi } from './broadcast-register-fallback';
import { E2E_ASSERT_TIMEOUT_MS } from './timing';
import { STARTER_TALKS_VERSION } from '../../../src/web/ui/starter-talk-seeds';

/**
 * Make my held Talks public: talk exchange is automatic (OPEN-112), so switching a Talk to
 * Broadcast On is the user's only step left. Talks created with `isPublic: false` (or the editor's
 * Public box unchecked) are held until this runs. Expired Talks stay as they are.
 */
export async function publishHeldTalks(page: Page, talkIds?: readonly string[]): Promise<string[]> {
  return page.evaluate(({ requested, starterVersion }) => {
    const w = window as unknown as { __iinpublic_app?: { getApp: () => any }; __e2eHeldTalkIds?: string[] };
    const app = w.__iinpublic_app?.getApp?.();
    const ui = app?.uiManager;
    if (!ui?.setTalkDisabled || !ui?.getMyTalks) throw new Error('uiManager not ready to publish Talks');
    const mine = ui.getMyTalks() as Record<string, any>;
    const key = `iinpublic_starter_talks_v${starterVersion}:${app.currentUser?.id ?? ''}`;
    const raw = localStorage.getItem(key) ?? (window as any).__iinpublic_collection?.('settings')?.[key];
    const starterState = raw ? JSON.parse(raw) as { seeded?: boolean; talkIds?: string[] } : null;
    const starters = new Set(starterState?.talkIds ?? []);
    const registered = new Set(w.__e2eHeldTalkIds ?? []);
    const requestedIds = requested ? new Set(requested) : null;
    const now = Date.now();
    const held = Object.entries(mine)
      .filter(([, talk]) => talk?.disabled && (talk.role === 'created' || talk.role === 'copied'))
      // Legacy batch callers expect their private fixtures to go out together. Starter seeding
      // claims its marker before writing any Talks and records the ids only when it finishes.
      // Until that point, only explicitly registered Talk ids are safe to publish.
      .filter(([id]) => requestedIds ? requestedIds.has(id) : !starters.has(id)
        && (!starterState?.seeded || starters.size > 0 || registered.has(id)))
      .filter(([, talk]) => {
        const raw = talk.expiresAt ?? talk.fullTalk?.expiresAt;
        const at = typeof raw === 'number' ? raw : raw ? new Date(raw).getTime() : NaN;
        return !(Number.isFinite(at) && now > at);
      })
      .map(([id]) => id);
    for (const id of held) ui.setTalkDisabled(id, false);
    const published = new Set(held);
    w.__e2eHeldTalkIds = [...registered].filter((id) => !published.has(id));
    return held;
  }, { requested: talkIds ? [...talkIds] : undefined, starterVersion: STARTER_TALKS_VERSION });
}

/**
 * OUT rows exist and at least one talk can be sent (pending or broadcastable). Held Talks are made
 * public first: that is the user's only step now that exchange is automatic (OPEN-112).
 */
export async function waitForPendingBroadcastTalkIds(page: Page, timeoutMs: number, talkIds?: readonly string[]): Promise<void> {
  if (talkIds) await publishHeldTalks(page, talkIds);
  else await publishHeldTalks(page).catch(() => []);
  await expect
    .poll(
      async () => {
        const n = await page.evaluate((requested) => {
          const app = (window as unknown as { __iinpublic_app?: { getApp: () => any } }).__iinpublic_app?.getApp?.();
          const ui = app?.uiManager;
          const pending = ui?.getPendingBroadcastTalkIds?.() as string[] | undefined;
          const fallback = ui?.getBroadcastableTalkIds?.() as string[] | undefined;
          const available = new Set([...(pending ?? []), ...(fallback ?? [])]);
          if (requested ? requested.every((id) => available.has(id)) : available.size > 0) return 'ok';
          return 'broadcastable=0';
        }, talkIds ? [...talkIds] : undefined);
        return n;
      },
      { timeout: timeoutMs, intervals: [200, 400, 800] },
    )
    .toBe('ok');
}

/**
 * Deliver my public Talks to the current list now. Exchange is automatic (OPEN-112) and there is no
 * Broadcast button or audience dialog any more; this drives the same delivery path the automatic
 * exchange uses, so a spec knows when its Talks have gone out. (Name kept for the many callers.)
 */
export async function confirmBroadcastTagPreambleIfVisible(
  page: Page,
  timeoutMs = E2E_ASSERT_TIMEOUT_MS,
  opts?: { minGunPeers?: number; requirePreambleUi?: boolean; talkIds?: readonly string[] },
): Promise<void> {
  const minPeers = opts?.minGunPeers ?? 1;
  await waitForPendingBroadcastTalkIds(page, timeoutMs, opts?.talkIds);
  if (minPeers > 0) await waitForChatroomMemberCountViaApi(page, minPeers, timeoutMs);
  await deliverBroadcastViaAppPath(page, { minReceivers: minPeers, talkIds: opts?.talkIds });
}
