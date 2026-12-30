/**
 * J-NEARBY-13: somebody near me runs an app older than MIN_PEER_APP_VERSION. Those with a current app
 * neither list them nor get their Talks, and go on as usual among themselves. Shared by
 * phone-path/46 (phone nodes) and staged/stage3/87 (browsers).
 */
import { expect } from '@playwright/test';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { enableAuthoredTalkBroadcast, readCreatedTalkFromMyTalks } from '../helpers/talk-demo-ui';
import { nearbyListIds } from '../native-app/helpers/native-app';
import { everyoneListsEveryone, type NearbyParticipant } from './nearby-ring-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** What an app says about itself that is just too old. */
export const TOO_OLD_VERSION = '1.0.499';
/** A Talk between people near each other needs 1 to 4 s; what has not come after this does not come. */
const STAYS_AWAY_MS = 8_000;

const isOnline = (asker: NearbyParticipant, userId: string): Promise<boolean> => asker.actor.page.evaluate(async (id) => {
  const response = await fetch(`${(window as any).__iinpublic_app.getApp().getBackendApiBase()}/api/nearby/v3/online`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userIds: [id] }),
  });
  return ((await response.json()) as { online?: string[] }).online?.includes(id) === true;
}, userId);

const incomingTitles = (person: NearbyParticipant): Promise<string[]> => person.actor.page.evaluate(async () =>
  ((await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? []).map((row: any) => String(row?.title)));

async function broadcast(author: NearbyParticipant, title: string): Promise<void> {
  await createSimpleFlowTalk(author.actor.page, title, 'Yes', 'No', { isPublic: false });
  const { talkId } = await readCreatedTalkFromMyTalks(author.actor.page, title);
  await enableAuthoredTalkBroadcast(author.actor.page, talkId);
}

export async function oldAppJourney(
  [tom, ann, old]: [NearbyParticipant, NearbyParticipant, NearbyParticipant],
  runId: string,
): Promise<void> {
  await everyoneListsEveryone([tom, ann]);
  // The old app is really there: the hub has its card and introduces it to everybody near it.
  await expect.poll(() => isOnline(tom, old.userId), { timeout: 60_000, message: 'the hub knows the old app' }).toBe(true);

  await broadcast(old, `${runId} from the old app`);
  await broadcast(ann, `${runId} from Ann`);
  await expect.poll(() => incomingTitles(tom), { timeout: 60_000, message: 'Tom gets the Talk of the current app' })
    .toContain(`${runId} from Ann`);
  await tom.actor.page.waitForTimeout(STAYS_AWAY_MS);
  for (const person of [tom, ann]) {
    expect(await incomingTitles(person), `${person.actor.id} gets nothing from the old app`).not.toContain(`${runId} from the old app`);
    expect(await nearbyListIds(person.actor.page), `${person.actor.id} does not list the old app`).not.toContain(old.userId);
  }
  expect(await isOnline(tom, old.userId), 'the old app was there all the time').toBe(true);
  expect(await incomingTitles(old), 'the old app gets nothing either').not.toContain(`${runId} from Ann`);
}
