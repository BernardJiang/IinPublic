/**
 * J-NEARBY-10: three people near each other, one is suddenly gone (battery, closed browser). What I
 * write next still reaches the other one at once. Shared by phone-path/45 (phone nodes) and
 * staged/stage3/86 (browsers). On two real phones it took 11 s (native-app/55, 2026-12-29).
 */
import { expect, test } from '@playwright/test';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { enableAuthoredTalkBroadcast, readCreatedTalkFromMyTalks } from '../helpers/talk-demo-ui';
import { everyoneListsEveryone, type NearbyParticipant } from './nearby-ring-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Links notice that the other side is gone after 5 to 7 s; the gone one stays on the lists longer. */
const NOTICED_MS = 9_000;
/** What somebody who is gone may cost the others. Waiting for them costs 5 s, and twice for a new Talk. */
const MAY_COST_MS = 3_000;

/** Switches a new Talk of `author` on and returns how long it took to be on `receiver`'s device. */
async function sendTo(author: NearbyParticipant, receiver: NearbyParticipant, title: string): Promise<number> {
  await createSimpleFlowTalk(author.actor.page, title, 'Yes', 'No', { isPublic: false });
  const { talkId } = await readCreatedTalkFromMyTalks(author.actor.page, title);
  await enableAuthoredTalkBroadcast(author.actor.page, talkId);
  const startedAt = Date.now();
  await expect.poll(() => receiver.actor.page.evaluate(async (wanted) => {
    const rows = (await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? [];
    return rows.some((row: any) => row?.title === wanted);
  }, title), { timeout: 60_000, intervals: [100], message: `${receiver.actor.id} should receive ${title}` }).toBe(true);
  return Date.now() - startedAt;
}

export async function someoneJustLeftJourney(
  people: [NearbyParticipant, NearbyParticipant, NearbyParticipant],
  leave: () => Promise<void>,
  runId: string,
): Promise<void> {
  const [author, receiver, gone] = people;
  await everyoneListsEveryone(people);
  // Both are linked to the author and get what she writes.
  await sendTo(author, gone, `${runId} still here`);
  const usual = await sendTo(author, receiver, `${runId} all here`);

  await leave();
  await author.actor.page.waitForTimeout(NOTICED_MS);
  const took: number[] = [];
  for (const n of [1, 2]) took.push(await sendTo(author, receiver, `${runId} gone ${n}`));
  const result = `on ${receiver.actor.id}'s device after ${took.join(' and ')} ms, with everybody there ${usual} ms`;
  console.log(`[someone-left] ${result}`);
  test.info().annotations.push({ type: 'timing', description: result });
  expect(Math.max(...took), `nobody waits for somebody who is gone (${result})`).toBeLessThan(usual + MAY_COST_MS);
}
