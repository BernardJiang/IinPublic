/**
 * J-LINK-01 and J-ERASE-01 on the phone route (OPEN-121 follow-on, 2026-11-29). One person, two
 * phones: A (phone A) and B (a phone node of this spec's own, on a data dir that survives a
 * stop). They link with a one-time code; A hands its history to B through Sync-before-erase and
 * Erase becomes possible only after B's signed acknowledgement; B's phone goes off, A unlinks it,
 * and B — back on the same data — shows "Removed" by itself; B then erases and starts with a new
 * identity. The journey body is shared: `journeys/device-link-journey.ts`. Web route:
 * stage2/73-identity-link-mutual, stage2/74-device-handoff-transfer, stage2/72-sync-before-erase.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { eraseRetiredDevice, handoffBeforeErase, linkDevices, unlinkWhileAway } from '../journeys/device-link-journey';
import { closeUsers, openUser, resetPhonePath, startPhoneNode, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('Two phones of one person: link, hand over, unlink while away, erase', () => {
  let a: JourneyUser | undefined;
  let b: JourneyUser | undefined;
  let phoneB: SpecPhoneNode | undefined;
  // Test data in one fixed folder per port, wiped at the start (owner rule, 2026-11-27).
  const dataDir = path.join(os.tmpdir(), 'iinpublic-e2e-phone', `link-${PHONE_PATH_SPEC_PORTS.linkPhone}`);

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });
  });

  test.afterEach(async () => {
    await closeUsers(a, b);
    a = b = undefined;
    await phoneB?.stop();
    phoneB = undefined;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('link → handoff before erase → unlink while B is off → B erases to a new identity', async ({ browser }) => {
    test.setTimeout(480_000);
    phoneB = await startPhoneNode(PHONE_PATH_SPEC_PORTS.linkPhone, PHONE_PATH_PORTS.hub, dataDir);
    a = await openUser(browser, 'A', 'phoneA');
    b = await openUser(browser, 'B', 'phoneB', { baseUrl: phoneB.url });

    await linkDevices(actor(a), actor(b), { timeoutMs: 30_000 });
    await handoffBeforeErase(actor(a), actor(b), { arrivalTimeoutMs: 90_000 });

    const context = b.context;
    const bPage = await unlinkWhileAway(actor(a), actor(b), {
      // B's phone is off: the app closes and its node stops.
      away: async () => {
        await b!.page.close();
        await phoneB!.stop();
      },
      // Back on the same data.
      back: async () => {
        phoneB = await startPhoneNode(PHONE_PATH_SPEC_PORTS.linkPhone, PHONE_PATH_PORTS.hub, dataDir);
        b = await openUser(browser, 'B', 'phoneB', { baseUrl: phoneB.url, context });
        return b.page;
      },
    });
    const { before, after } = await eraseRetiredDevice(bPage, `http://127.0.0.1:${PHONE_PATH_PORTS.hub}`);
    test.info().annotations.push({ type: 'identity', description: `B erased: ${before.slice(0, 8)}… → ${after.slice(0, 8)}…` });
  });
});
