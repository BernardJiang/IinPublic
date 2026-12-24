/**
 * OPEN-81 walk, 2026-12-13: a Tag Talk sends itself on save, and that send never told the match
 * collection. The outing then listed no one the Talk reached until they replied, dropped most
 * replies, and lost the late reply that arrived after the outing ended.
 *
 * Tom writes a Tag Talk during an outing; Jerry receives it. Tom's outing must list Jerry before he
 * answers. Tom ends the outing, Jerry likes the Talk, and the reply lands in Tom's ended outing.
 */
import { chromium, Browser, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import {
  bootstrapUser,
  clickIncomingTagDecision,
  waitForIncomingTalkClusterOnLocalGun,
  waitForTabActive,
} from '../../helpers/talks-matching-flow';
import { selectTalkEditorType } from '../../helpers/talk-editor-e2e';
import { submitTalkEditorAndWaitForOut } from '../../helpers/talk-demo-ui';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';

type Session = {
  id: string; endedAt?: string; talkIds: string[]; reachedPeerIds: string[];
  results: Array<{ peerId: string; talkId: string; outcome: string; capturedAt: string }>;
};

async function sessions(page: Page): Promise<Session[]> {
  return page.evaluate(async () => {
    const data = await (window as any).__iinpublic_collection('appData');
    const raw = data?.iinpublic_match_collection_sessions_v1;
    const store = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return store?.sessions ?? [];
  });
}

const userId = (page: Page): Promise<string> => page.evaluate(() => String(
  JSON.parse(localStorage.getItem('iinpublic_cached_user_v1') || '{}').id || localStorage.getItem('iinpublic_user_id') || '',
));

test.describe('Match collection: reached people and late replies', () => {
  let browserTom: Browser;
  let browserJerry: Browser;

  test.beforeAll(async () => {
    browserTom = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    browserJerry = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await browserTom?.close().catch(() => {});
    await browserJerry?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('a Talk that sends itself on save lists its receiver and keeps the late reply', async () => {
    test.setTimeout(240_000);
    const { page: tom } = await bootstrapUser(browserTom, 'Tom', 'Tom Outing');
    const { page: jerry } = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Outing');
    await expect(tom.locator('[data-testid="nearby-headcount"]')).toHaveAttribute('data-status-bar-base', /^1 nearby/, { timeout: 60_000 });
    const jerryId = await userId(jerry);
    expect(jerryId).not.toBe('');

    // A Tag Talk with "send to chatroom" left as it is: saving sends it.
    const title = `Outing test: do you like cats ${Date.now()}?`;
    await tom.click('.nav-btn[data-view="talks"]');
    await waitForTabActive(tom, 'talks');
    await tom.click('#create-talk-btn');
    await tom.waitForSelector('#talk-editor-form');
    await tom.fill('#talk-title', title);
    await selectTalkEditorType(tom, 'tag');
    await submitTalkEditorAndWaitForOut(tom, title);
    await waitForIncomingTalkClusterOnLocalGun(jerry, title, { timeout: 90_000, polling: 500 });

    // Jerry has not answered, yet Tom's running outing holds the Talk and lists Jerry as reached.
    await expect.poll(async () => {
      const active = (await sessions(tom)).find((session) => !session.endedAt);
      return active ? { talks: active.talkIds.length, jerry: active.reachedPeerIds.includes(jerryId) } : null;
    }, { timeout: 60_000 }).toEqual({ talks: 1, jerry: true });
    const outingId = (await sessions(tom)).find((session) => !session.endedAt)!.id;
    const talkId = (await sessions(tom)).find((session) => session.id === outingId)!.talkIds[0]!;

    // Tom ends the outing; only then does Jerry like the Talk.
    await tom.click('.nav-btn[data-view="settings"]');
    await waitForTabActive(tom, 'settings');
    await openSettingsSection(tom, SETTINGS_SECTION.talkBehavior);
    await tom.locator('#settings-match-collection-enabled').setChecked(false);
    await expect.poll(async () => Boolean((await sessions(tom)).find((session) => session.id === outingId)?.endedAt)).toBe(true);
    await clickIncomingTagDecision(jerry, title, 'like', { timeout: 60_000 });

    // The late reply reaches Tom and is kept in the ended outing.
    await expect.poll(async () => {
      const outing = (await sessions(tom)).find((session) => session.id === outingId);
      return outing?.results.filter((row) => row.peerId === jerryId && row.talkId === talkId).map((row) => row.outcome);
    }, { timeout: 90_000 }).toEqual(['match']);
  });
});
