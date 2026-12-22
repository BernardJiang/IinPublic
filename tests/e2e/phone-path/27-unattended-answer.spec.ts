/**
 * J-AUTO-04 on the phone route (owner direction 2026-12-06, step 3): the app's node answers a Talk
 * while no window is open. The journey body is shared with native-app/48 (real phones):
 * tests/e2e/journeys/unattended-answer-journey.ts. Here Alice's app is a page on her phone node;
 * closing the page leaves the node running.
 */
import * as fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { unattendedAnswerJourney } from '../journeys/unattended-answer-journey';
import type { TestActor } from '../helpers/test-actor';
import { closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('The node answers with no window open', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    dataDir = '';
  });

  test('J-AUTO-04: Alice\'s app is closed; her node\'s chatbot answers Bob\'s Talk', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const { timings } = await unattendedAnswerJourney(actor(alice), actor(bob), {
      close: async () => { await alice!.page.close(); },
      waiting: async () => {
        const response = await fetch(`${alice!.nodeUrl}/api/peer/waiting`).catch(() => null);
        return response?.ok ? Number(((await response.json()) as { count?: number }).count) || 0 : 0;
      },
      reopen: async () => {
        const reopened = await openUser(browser, 'Alice', 'phoneA', { context: alice!.context, ...(alice!.nodeUrl ? { baseUrl: alice!.nodeUrl } : {}) });
        alice = { ...alice!, page: reopened.page };
        return reopened.page;
      },
    });
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });

  test('the node restarts before the app returns: the reopened app still does its part', async ({ browser }) => {
    // The node keeps what it answered in the device core, not only in its event queue: a node
    // restart (Android restarts a crashed service on its own) before the app is opened again
    // must not lose the app's part of the answer (its records, the conversation with Bob).
    test.setTimeout(420_000);
    dataDir = specDataDir('unattended-restart', PHONE_PATH_SPEC_PORTS.unattendedRestartPhone);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.unattendedRestartPhone, PHONE_PATH_PORTS.hub, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url });
    bob = await openUser(browser, 'Bob', 'phoneB');
    const questions = async (): Promise<{ count: number; latestAt: number }> => {
      const response = await fetch(`${phone!.url}/api/peer/waiting`).catch(() => null);
      return response?.ok ? await response.json() as { count: number; latestAt: number } : { count: 0, latestAt: 0 };
    };
    const { timings } = await unattendedAnswerJourney(actor(alice), actor(bob), {
      close: async () => { await alice!.page.close(); },
      waiting: async () => (await questions()).count,
      reopen: async () => {
        // The phone alerts when `latestAt` is newer than its last alert: a restarted node must say
        // the same question waits, at the same time, or the phone alerts for it again (D10).
        const before = await questions();
        expect(before.count).toBe(1);
        await phone!.stop();
        phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.unattendedRestartPhone, PHONE_PATH_PORTS.hub, dataDir);
        expect(await questions()).toEqual(before);
        const reopened = await openUser(browser, 'Alice', 'phoneA', { context: alice!.context, baseUrl: phone.url });
        alice = { ...alice!, page: reopened.page };
        return reopened.page;
      },
    });
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });
});
