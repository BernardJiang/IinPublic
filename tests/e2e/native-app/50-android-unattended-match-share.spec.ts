/**
 * Steps B and D of "everything goes into the node" on two real phones (owner 2026-12-07): Bob
 * matches Alice's Talk while her app is closed; her phone's node keeps the conversation and sends
 * him the Talk's file (IPFS_SHARE plus a mailbox copy, posted by the node). Journey shared with
 * phone-path/28 (tests/e2e/journeys/unattended-match-share-journey.ts).
 *
 * Alice's app is closed with BACK, which destroys the Activity (and its WebView) on Android 11 and
 * older while the node's foreground service keeps running. Name an Android ≤ 11 phone first.
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice: Android ≤ 11>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/50-android-unattended-match-share.spec.ts
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ANDROID_PACKAGE, closeAndroidWindow } from './helpers/native-app-android';
import { expect, needPhones, phoneSerials, test } from './helpers/phone-pair';
import { unattendedMatchShareJourney } from '../journeys/unattended-match-share-journey';

const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = phoneSerials();


/** The node process is still alive (its pid), whatever the Activity did. */
async function appPid(serial: string): Promise<string> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', 'pidof', ANDROID_PACKAGE], { timeout: 5_000 }).catch(() => ({ stdout: '' }));
  return String(stdout).trim();
}

test.describe('Two real phones: the node keeps a match on my Talk with the app closed', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  test.afterEach(async ({ phones }, testInfo) => { await phones.attachFailure(testInfo); });

  test('Alice\'s app is closed; Bob matches her Talk and gets its file from her node, once', async ({ phones }, testInfo) => {
    test.setTimeout(900_000);
    const [serialA, serialB] = SERIALS as [string, string];
    await needPhones([serialA, serialB]);
    // Two people who have never met: the match must make their first conversation.
    const actors = await phones.open([serialA, serialB], { fresh: true });
    let pidBefore = '';
    const { timings } = await unattendedMatchShareJourney(actors[0]!, actors[1]!, {
      close: async () => {
        pidBefore = await closeAndroidWindow(serialA);
      },
      reopen: async () => {
        expect(await appPid(serialA), 'the node stopped while the app was closed').toBe(pidBefore);
        return (await phones.reopen(serialA, { keepNode: true })).window;
      },
    }, { automaticPublication: true });
    console.log(`[match-share] ${JSON.stringify(timings)}`);
    await testInfo.attach('match-share-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
  });
});
