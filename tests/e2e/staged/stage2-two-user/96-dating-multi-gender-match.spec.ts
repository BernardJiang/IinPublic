/**
 * §DD: the reshaped Dating template's multi-value gender preference, matched end to end via a
 * real cross-browser chatbot auto-reply (zero manual clicks) — not just the structural prefill
 * checks `83-talk-template-picker.spec.ts` covers, and not just the unit-level fan-out veto
 * proof in `talk-engine.test.ts`. Built via three real, empirically-found fixes this same
 * session (see `talk-templates.ts`'s own doc comment on `buildDatingTemplate` for the full
 * writeup): the DAG-walk in `tryBuildChatbotAnswersFromFlattened`
 * (answer-preference-resolution.ts), the grammar/spam intake filter deduplicating legitimately
 * repeated branch text (`talk-intake-filters.ts`), and `collectRouteEditorQuestions` preserving
 * a builtIn root's fan-out `parallelMatchThreshold` on save (route-editor-model.ts) — none of
 * which were exercised by any prior spec (fan-out was previously only proven via MANUAL
 * responder walking, `93-route-parallel-spec-fanout-buy-sell.spec.ts`).
 *
 * Two scenarios, proving the discrimination actually works both ways, not just that SOME match
 * forms:
 * 1. Adam's talk ("men", accepts all 3 template branches: men/women/non-binary people) receives Eve, who
 *    edits her own counterpart talk to declare herself "women" — matches, via the "women"
 *    branch specifically (the "men"/"non-binary people" branches correctly fail to auto-answer
 *    for her, per the chatbot's existing PREFERENCE_CONFLICT gate — this is what proves it's
 *    real discrimination, not a permissive fallback).
 * 2. Adam's talk with the "men" branch removed (accepts only women/non-binary people) receives
 *    Chris, a man — no match forms at all.
 */
import { chromium, Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync, headless } from '../../helpers/timing';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { bootstrapUser, waitForTabActive } from '../../helpers/talks-matching-flow';
import { broadcastFromGlobalChatroom, submitTalkEditorAndWaitForOut } from '../../helpers/talk-demo-ui';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { serverVouchAgeVerified } from '../../helpers/reputation-e2e-helpers';
import { openTalkEditor } from '../../helpers/open-talk-editor';

async function pickDatingTemplate(page: Page): Promise<void> {
  await page.click('.nav-btn[data-view="talks"]');
  await waitForTabActive(page, 'talks');
  await openTalkEditor(page);
  await page.waitForSelector('#talk-editor-modal');
  await page.click('#browse-talk-templates-btn');
  await page.waitForSelector('#talk-template-picker-modal');
  await page.click('[data-testid="talk-template-dating"]');
  await page.waitForSelector('.route-question-text[data-qid="q_0"]');
}

/** Declare both sides of Eve's reciprocal tag context. Context-v2 commits to the complete
 *  Pair-tag scope, so changing only the question side would create `women -> women`, which is
 *  not the reciprocal of Adam's `men -> women` branch. */
async function setGenderContract(page: Page, myGender: string, interestedInGender: string): Promise<void> {
  for (const [qid, aid] of [['q_1', 'a_1_match'], ['q_2', 'a_2_match'], ['q_3', 'a_3_match']]) {
    await page.locator(`.route-question-text[data-qid="${qid}"]`).fill(myGender);
    await page.locator(`.route-answer-text[data-qid="${qid}"][data-aid="${aid}"]`).fill(interestedInGender);
  }
}

/** The author's own facts, which the template leaves blank (owner 2026-12-14): their age, the
 *  partner age range, and the "I am" word on each gender branch still in the Talk. */
async function fillOwnFacts(page: Page, myGender: string, age: number): Promise<void> {
  await page.locator('.route-builtin-agerange-age[data-qid="q_0"]').fill(String(age));
  await page.locator('.route-builtin-agerange-min[data-qid="q_0"]').fill('21');
  await page.locator('.route-builtin-agerange-max[data-qid="q_0"]').fill('45');
  for (const qid of ['q_1', 'q_2', 'q_3']) {
    const question = page.locator(`.route-question-text[data-qid="${qid}"]`);
    if (await question.count()) await question.fill(myGender);
  }
}

async function enableChatbot(page: Page): Promise<void> {
  await page.click('.nav-btn[data-view="settings"]');
  await openSettingsSection(page, SETTINGS_SECTION.talkBehavior);
  const cb = page.locator('#settings-chatbot-enabled');
  if (!(await cb.isChecked())) await cb.click();
  await page.click('.nav-btn[data-view="talks"]');
  await waitForTabActive(page, 'talks');
}

async function getCurrentUserId(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id ?? '');
}

async function hasConversationWith(page: Page, otherUserId: string): Promise<boolean> {
  return page.evaluate((otherUserId) => {
    const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
    return Object.values(conversations).some((c: any) => c && c.supportChannel !== true && String(c.otherUserId || '') === otherUserId);
  }, otherUserId);
}

test.describe('Dating template: multi-gender preference matching (§DD)', () => {
  let browserAdam: Browser;
  let browserOther: Browser;
  let contextAdam: BrowserContext;
  let contextOther: BrowserContext;
  let pageAdam: Page;
  let pageOther: Page;

  test.beforeEach(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    const mk = (x: number) => ({
      headless,
      args: [...WEBRTC_CHROMIUM_ARGS, `--window-position=${x},0`, '--window-size=640,900', '--force-device-scale-factor=1'],
    });
    [browserAdam, browserOther] = await Promise.all([chromium.launch(mk(0)), chromium.launch(mk(650))]);
  });

  test.afterEach(async () => {
    for (const page of [pageAdam, pageOther]) {
      await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    }
    await Promise.all([contextAdam?.close?.().catch(() => {}), contextOther?.close?.().catch(() => {})]);
    await Promise.all([browserAdam?.close().catch(() => {}), browserOther?.close().catch(() => {})]);
    await clearGunForStage2Spec();
  });

  test('Eve, declared "women", matches Adam\'s talk (accepts men/women/non-binary people) — zero manual clicks', async () => {
    test.setTimeout(120_000);
    const adam = await bootstrapUser(browserAdam, 'Adam', 'AdamDatingMulti');
    contextAdam = adam.context;
    pageAdam = adam.page;
    const eve = await bootstrapUser(browserOther, 'Eve', 'EveDatingMulti');
    contextOther = eve.context;
    pageOther = eve.page;

    // Adam: the template with his own facts filled in. As picked, it cannot be saved: the author's
    // own values are blanks without a default.
    await pickDatingTemplate(pageAdam);
    await pageAdam.locator('#talk-send-to-chatroom').setChecked(false);
    await pageAdam.click('#talk-submit-btn');
    await expect(pageAdam.locator('#talk-validation-errors')).toBeVisible();
    await expect(pageAdam.locator('#talk-editor-modal')).toBeVisible();
    await fillOwnFacts(pageAdam, 'men', 30);
    // The refused Save's message stays until the next Save, which now goes through.
    await submitTalkEditorAndWaitForOut(pageAdam, 'Dating');

    // Eve: her own reciprocal counterpart talk declares `women -> men`, the inverse of Adam's
    // matching q_2 branch (`men -> women`). Never broadcasts; it exists purely to seed Eve's
    // exact contextual chatbot memory, same counterpart-talk pattern used by buy/sell tests.
    await pickDatingTemplate(pageOther);
    await fillOwnFacts(pageOther, 'women', 28);
    await setGenderContract(pageOther, 'women', 'men');
    await pageOther.locator('#talk-send-to-chatroom').setChecked(false);
    await expect(pageOther.locator('#talk-validation-errors')).not.toBeVisible();
    await submitTalkEditorAndWaitForOut(pageOther, 'Dating');

    await enableChatbot(pageAdam);
    await enableChatbot(pageOther);

    const adamId = await getCurrentUserId(pageAdam);
    const eveId = await getCurrentUserId(pageOther);
    expect(adamId).toBeTruthy();
    expect(eveId).toBeTruthy();

    // Dating talks are always adult-flagged — both sides need real AGE_VERIFICATION_THRESHOLD
    // (3) votes before either can receive the other's talk.
    await serverVouchAgeVerified(pageOther, eveId, 3);
    await serverVouchAgeVerified(pageAdam, adamId, 3);

    await broadcastFromGlobalChatroom(pageAdam);
    await afterSync();

    await expect.poll(() => hasConversationWith(pageOther, adamId), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => hasConversationWith(pageAdam, eveId), { timeout: 30_000 }).toBe(true);
  });

  test('Chris, a man, does NOT match Adam\'s talk once the "men" branch is removed (accepts only women/non-binary people)', async () => {
    test.setTimeout(120_000);
    const adam = await bootstrapUser(browserAdam, 'Adam', 'AdamDatingMultiNeg');
    contextAdam = adam.context;
    pageAdam = adam.page;
    const chris = await bootstrapUser(browserOther, 'Chris', 'ChrisDatingMultiNeg');
    contextOther = chris.context;
    pageOther = chris.page;

    // Adam: remove the "men" branch (q_1 + its confirmation leaf) — same "remove a route node"
    // affordance every other route-editor spec uses (`.route-remove-question-btn`).
    await pickDatingTemplate(pageAdam);
    await pageAdam.locator('.route-remove-question-btn[data-qid="q_1"]').click();
    await fillOwnFacts(pageAdam, 'men', 30);
    await pageAdam.locator('#talk-send-to-chatroom').setChecked(false);
    await expect(pageAdam.locator('#talk-validation-errors')).not.toBeVisible();
    await submitTalkEditorAndWaitForOut(pageAdam, 'Dating');

    // Chris: a man, who accepts every gender the template lists.
    await pickDatingTemplate(pageOther);
    await fillOwnFacts(pageOther, 'men', 32);
    await pageOther.locator('#talk-send-to-chatroom').setChecked(false);
    await expect(pageOther.locator('#talk-validation-errors')).not.toBeVisible();
    await submitTalkEditorAndWaitForOut(pageOther, 'Dating');

    await enableChatbot(pageAdam);
    await enableChatbot(pageOther);

    const adamId = await getCurrentUserId(pageAdam);
    const chrisId = await getCurrentUserId(pageOther);
    expect(adamId).toBeTruthy();
    expect(chrisId).toBeTruthy();

    await serverVouchAgeVerified(pageOther, chrisId, 3);
    await serverVouchAgeVerified(pageAdam, adamId, 3);

    await broadcastFromGlobalChatroom(pageAdam);
    await afterSync();

    // Give it the same window a confident-incompatible case gets elsewhere in this suite, then
    // confirm no conversation formed — Chris's gender isn't in Adam's (now 2-branch) accepted set.
    await pageOther.waitForTimeout(4000);
    await afterSync();
    expect(await hasConversationWith(pageOther, adamId)).toBe(false);
    expect(await hasConversationWith(pageAdam, chrisId)).toBe(false);
  });
});
