/** Select the real authored Talk seeded by the app, then use its ordinary Broadcast switch. */
import { expect, type Page } from '@playwright/test';
import type { Talk } from '../../../src/shared/types';
import { STARTER_TALKS_VERSION, starterTalkDrafts } from '../../../src/web/ui/starter-talk-seeds';
import type { UiLanguage } from '../../../src/web/ui/ui-translations';
import { editTalkFromRow } from './open-talk-editor';
import { enableAuthoredTalkBroadcast, submitTalkEditorAndWaitForOut } from './talk-demo-ui';

const STARTER_TITLES = {
  coffee: { en: 'Meet for coffee?', zh: '一起喝咖啡吗？' },
  dogs: { en: 'Dog lovers', zh: '爱狗人士' },
  tennis: { en: 'Tennis partner', zh: '找网球搭档' },
} satisfies Record<string, Record<UiLanguage, string>>;

export type StarterTalkName = keyof typeof STARTER_TITLES;
export type StarterTalkFixture = { talkId: string; graphTalkId: string; authorId: string; title: string; talkData: Talk; starterIds: string[] };

export async function selectStarterTalk(page: Page, name: StarterTalkName): Promise<StarterTalkFixture> {
  const started = Date.now();
  const locale = await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.getUiLanguage()) as UiLanguage;
  const title = STARTER_TITLES[name][locale];
  const drafts = starterTalkDrafts(locale);
  expect(drafts.some((talk) => talk.title === title && talk.type === 'flow')).toBe(true);
  await page.locator('.nav-btn[data-view="talks"]').evaluate((button) => (button as HTMLElement).click());
  let selected: StarterTalkFixture | null = null;
  await expect.poll(async () => {
    selected = await page.evaluate(({ wanted, version, count }) => {
      const app = (window as any).__iinpublic_app.getApp();
      const authorId = app.currentUser.id as string;
      const key = `iinpublic_starter_talks_v${version}:${authorId}`;
      const raw = localStorage.getItem(key) ?? (window as any).__iinpublic_collection?.('settings')?.[key];
      const starterIds = raw ? JSON.parse(raw).talkIds as string[] : [];
      if (starterIds?.length !== count) return null;
      const mine = (window as any).__iinpublic_collection('myTalks') as Record<string, any>;
      const talkId = starterIds.find((id) => mine[id]?.title === wanted);
      const row = talkId ? mine[talkId] : undefined;
      if (!talkId || row?.role !== 'created' || row.disabled !== true || row.fullTalk?.authorId !== authorId) return null;
      if (!starterIds.every((id) => mine[id]?.role === 'created')) return null;
      // Initial seeding can assign a content CID before the graph's id source is ready. The
      // device graph projects that app id alongside the distinct authored graph id sent to peers.
      const graphTalkId = row.fullTalk.graphTalkId;
      if (typeof graphTalkId !== 'string' || !graphTalkId) return null;
      return { talkId, graphTalkId, authorId, title: wanted, talkData: row.fullTalk, starterIds };
    }, { wanted: title, version: STARTER_TALKS_VERSION, count: drafts.length });
    return selected !== null;
  }, { timeout: 60_000, message: `the author's private seeded ${title} should be ready` }).toBe(true);
  console.log('[starter-talk]', JSON.stringify({ selected: selected!.talkId, graphTalkId: selected!.graphTalkId, seedReadyMs: Date.now() - started }));
  return selected!;
}

/** Teach the chatbot the author's own positive answers through the existing Talk editor. */
export async function teachStarterFlow(page: Page, talk: StarterTalkFixture): Promise<void> {
  const started = Date.now();
  const row = page.locator(`.talk-list-item[data-role="created"][data-talk-id="${talk.talkId}"]`);
  await editTalkFromRow(page, row);
  const form = page.locator('#talk-editor-form');
  await expect(form).toHaveAttribute('data-editing-talk-id', talk.talkId);
  const questions = talk.talkData.questions!;
  await expect(form.locator('.question-item')).toHaveCount(questions.length);
  for (const [index, question] of questions.entries()) {
    const next = questions[index + 1];
    const answerIndex = question.answers.findIndex((choice) => next ? choice.nextQuestionId === next.id : choice.isMatch === true);
    expect(answerIndex).toBeGreaterThanOrEqual(0);
    const item = form.locator('.question-item').nth(index);
    await expect(item.locator('.question-text')).toHaveValue(question.text);
    const answer = item.locator('.answer-item').nth(answerIndex);
    await expect(answer.locator('.answer-text')).toHaveValue(question.answers[answerIndex]!.text);
    await answer.locator('.self-answer-radio').check();
  }
  await submitTalkEditorAndWaitForOut(page, talk.title);
  await expectStarterPublication(page, talk, []);
  console.log('[starter-talk]', JSON.stringify({ taught: talk.talkId, questions: questions.length, teachMs: Date.now() - started }));
}

/** Keep every other catalog item private, except one already published in the same journey. */
export async function publishStarterTalk(page: Page, talk: StarterTalkFixture, alreadyPublished: readonly string[] = []): Promise<void> {
  const started = Date.now();
  await enableAuthoredTalkBroadcast(page, talk.talkId);
  await expectStarterPublication(page, talk, [...alreadyPublished, talk.talkId]);
  console.log('[starter-talk]', JSON.stringify({ published: talk.talkId, publishMs: Date.now() - started }));
}

/** Withdraw the prior mismatch fixture before using a distinct Talk for the block scenario. */
export async function unpublishStarterTalk(page: Page, talk: StarterTalkFixture): Promise<void> {
  await page.locator('.nav-btn[data-view="talks"]').evaluate((button) => (button as HTMLElement).click());
  const row = page.locator(`.talk-list-item[data-role="created"][data-talk-id="${talk.talkId}"]`);
  const toggle = row.locator('.talk-broadcast-toggle-checkbox');
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expectStarterPublication(page, talk, []);
}

async function expectStarterPublication(page: Page, talk: StarterTalkFixture, publicIds: readonly string[]): Promise<void> {
  await expect.poll(() => page.evaluate(async ({ ids, publicIds }) => {
    const app = (window as any).__iinpublic_app.getApp();
    const mine = await app.coreRequest({ name: 'collection.snapshot', collection: 'myTalks' });
    return ids.every((id) => mine[id]?.disabled === !publicIds.includes(id));
  }, { ids: talk.starterIds, publicIds: [...publicIds] }), {
    timeout: 30_000, message: 'only the chosen starter Talks should be public in the durable store',
  }).toBe(true);
}

/** Real incoming graph rows must identify this author and this exact Talk, even with duplicate titles. */
function receivedStarterRow(page: Page, talk: StarterTalkFixture): Promise<{ talkId: string; identityKey: string } | null> {
  return page.evaluate(async ({ authorId, talkId, graphTalkId }) => {
    const app = (window as any).__iinpublic_app.getApp();
    const rows = await app.getLocalIncomingClustersForE2e();
    for (const row of rows) {
      const receivedId = row.senders?.[authorId]?.lastTalkId;
      if (receivedId === graphTalkId || receivedId === talkId) return { talkId: receivedId, identityKey: row.identityKey };
    }
    return null;
  }, { authorId: talk.authorId, talkId: talk.talkId, graphTalkId: talk.graphTalkId });
}

export async function receivedStarterTalkId(page: Page, talk: StarterTalkFixture): Promise<string> {
  return (await receivedStarterRow(page, talk))?.talkId ?? '';
}

export async function receivedStarterTalk(page: Page, talk: StarterTalkFixture): Promise<boolean> {
  return Boolean(await receivedStarterTalkId(page, talk));
}

/** Open the actual incoming cluster selected by sender and graph id, rather than a title match. */
export async function openReceivedStarterTalk(page: Page, talk: StarterTalkFixture): Promise<void> {
  let received: Awaited<ReturnType<typeof receivedStarterRow>> = null;
  await expect.poll(async () => {
    received = await receivedStarterRow(page, talk);
    return Boolean(received?.identityKey);
  }, { timeout: 60_000, message: `receive ${talk.title} from its author` }).toBe(true);
  await page.locator('.nav-btn[data-view="talks"]').click();
  const row = page.locator(`.talk-list-item[data-role="incoming"][data-identity-key="${received!.identityKey}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.locator('button.view-talk-btn').click();
  await expect(page.locator('#talk-response-modal .modal-content')).toBeVisible({ timeout: 30_000 });
}
