/**
 * A shared file cut off while it arrives, on two real phones (BUG-1; phone-path/32 with simulated phones).
 * Alice and Bob match and chat, Bob closes his app, Alice sends 12 MB in the chat. As soon as Bob's
 * node knows of the file its process is crashed; Android starts the service again with no window, and
 * the node gets the whole file. Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/56-android-interrupted-file.spec.ts
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ANDROID_PACKAGE, androidFocusedWindow, closeAndroidWindow, collectAndroidDiagnostics } from './helpers/native-app-android';
import { aliceAndBob, expect, needPhones, phoneSerials, test } from './helpers/phone-pair';
import { reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import { userId } from '../phone-path/phone-path-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const FILE_BYTES = 12 * 1024 * 1024;

const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 20_000 })).stdout).trim();
/** What each start of this phone's node wrote to its log, oldest first. */
const nodeRuns = async (serial: string): Promise<string[]> =>
  (await collectAndroidDiagnostics(serial)).nodeStdio.split(/^(?=\[embedded-node\] starting on )/m).filter((run) => run.startsWith('[embedded-node]'));

test.describe('Two real phones: a file cut off while it arrives', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(phoneSerials().length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');
  let forwarded: [string, string] | undefined;
  test.afterAll(async () => {
    if (forwarded) await adb(forwarded[0], 'forward', '--remove', `tcp:${forwarded[1]}`).catch(() => undefined);
  });
  test.afterEach(async ({ phones }, testInfo) => { await phones.attachFailure(testInfo); });

  test('Bob\'s node dies while a file arrives; started again with no window, it gets the whole file', async ({ phones }, testInfo) => {
    test.setTimeout(1_200_000);
    const [serialA, serialB] = aliceAndBob();
    await needPhones([serialA, serialB]);
    const [alice, bob] = await phones.openChat([serialA, serialB]);
    const runsBefore = (await nodeRuns(serialB)).length;
    expect(runsBefore).toBeGreaterThan(0);
    const bobId = await userId(bob.page);
    // Bob's own node, asked over adb; the token stays in this process.
    const token = await bob.page.evaluate(() => String((window as any).IinPublicBackground?.localNodeToken?.() ?? ''));
    expect(token.length, 'the shell gives its page the node token').toBeGreaterThanOrEqual(32);
    const port = await adb(serialB, 'forward', 'tcp:0', 'tcp:8088');
    forwarded = [serialB, port];
    const core = async (request: Record<string, unknown>): Promise<any> => {
      const response = await fetch(`http://127.0.0.1:${port}/api/core`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ request }),
      }).catch(() => null);
      return response?.ok ? ((await response.json()) as { value?: any }).value : undefined;
    };
    const pending = async (): Promise<string[] | undefined> => {
      const files = await core({ name: 'collection.snapshot', collection: 'pendingFiles' });
      return files === undefined ? undefined : Object.keys(files ?? {});
    };
    expect(await pending()).toEqual([]);

    const pid = await closeAndroidWindow(serialB);
    await reopenConversationFromContacts(alice.page, bobId);
    await alice.page.locator('#conversation-attach-input').setInputFiles({ name: 'trip.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(FILE_BYTES, 'iinpublic') });
    let cid = '';
    await expect.poll(async () => { cid = (await pending())?.[0] ?? ''; return cid; }, { timeout: 180_000, intervals: [100], message: 'the share never reached Bob\'s node' }).not.toBe('');
    await adb(serialB, 'shell', 'am', 'crash', pid);
    const crashedAt = Date.now();
    // From here on only its log tells: a new process has a new token, given to its own window alone.
    const short = cid.slice(0, 16);
    await expect.poll(async () => (await nodeRuns(serialB)).length, { timeout: 420_000, intervals: [1_000], message: 'Android did not start the node again' }).toBe(runsBefore + 1);
    const backMs = Date.now() - crashedAt;
    const restarted = async (): Promise<string> => (await nodeRuns(serialB)).at(-1) ?? '';
    await expect.poll(async () => /^\[dm\] still to fetch: (.*)$/m.exec(await restarted())?.[1] ?? '',
      { timeout: 120_000, intervals: [1_000], message: 'the node forgot the file it was getting' }).toBe(short);
    expect((await nodeRuns(serialB))[runsBefore - 1], 'the file had arrived before the crash: nothing was interrupted').not.toContain(`${short} is here`);

    await expect.poll(async () => Number(new RegExp(`${short} is here: (\\d+) bytes`).exec(await restarted())?.[1] ?? 0),
      { timeout: 420_000, intervals: [2_000], message: 'the restarted node did not get the file' }).toBeGreaterThanOrEqual(FILE_BYTES);
    const completeMs = Date.now() - crashedAt;
    expect(await androidFocusedWindow(serialB), 'Bob\'s app must stay closed').not.toContain(ANDROID_PACKAGE);
    console.log(`[interrupted-file] node back after ${backMs} ms, file complete after ${completeMs} ms`);
    await testInfo.attach('interrupted-file.json', { body: Buffer.from(JSON.stringify({ backMs, completeMs }, null, 2)), contentType: 'application/json' });
  });
});
