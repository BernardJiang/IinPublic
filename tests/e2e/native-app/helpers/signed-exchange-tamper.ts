import { expect } from '@playwright/test';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { ANDROID_PACKAGE, closeAndroidUser, launchAndroidUserViaAdb, type AndroidUser } from './native-app-android';
import { tamperChainedEvent } from '../../helpers/radisk-tamper';
import { waitForAppReady } from '../../helpers/timing';
import { expectTamperReported } from '../../journeys/signed-exchange-chain-journey';
import { userId } from '../../phone-path/phone-path-helpers';

const execFileAsync = promisify(execFile);
const RADATA = 'files/node-data/radata';

const adb = (serial: string, args: string[], timeout = 30_000) =>
  execFileAsync('adb', ['-s', serial, ...args], { timeout, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });

/** Rewrite one of the device's own chained events in the stopped app's radata (`run-as`). */
async function tamperOnPhone(serial: string, deviceId: string): Promise<number> {
  const names = String((await adb(serial, ['shell', 'run-as', ANDROID_PACKAGE, 'ls', RADATA])).stdout)
    .split('\n').map((name) => name.trim()).filter(Boolean);
  const files: Array<{ name: string; text: string }> = [];
  for (const name of names) {
    const { stdout } = await adb(serial, ['exec-out', 'run-as', ANDROID_PACKAGE, 'cat', `${RADATA}/${name}`]);
    if (String(stdout).includes('local/ev')) files.push({ name, text: String(stdout) });
  }
  const tampered = tamperChainedEvent(files, { field: 'title', device: deviceId });
  if (!tampered) throw new Error(`tamper: no chained Talk event of device ${deviceId} in ${serial}'s radata (${names.length} files)`);
  const local = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-tamper-')), 'radata-file');
  fs.writeFileSync(local, tampered.text);
  const staged = '/data/local/tmp/iinpublic-tamper';
  try {
    await adb(serial, ['push', local, staged]);
    await adb(serial, ['shell', 'chmod', '644', staged]);
    await adb(serial, ['shell', 'run-as', ANDROID_PACKAGE, 'cp', staged, `${RADATA}/${tampered.file}`]);
  } finally {
    // /data/local/tmp is never cleaned by the app: remove the staged file whatever happened.
    await adb(serial, ['shell', 'rm', '-f', staged]).catch(() => undefined);
    fs.rmSync(path.dirname(local), { recursive: true, force: true });
  }
  const check = String((await adb(serial, ['exec-out', 'run-as', ANDROID_PACKAGE, 'cat', `${RADATA}/${tampered.file}`])).stdout);
  expect(check, 'the tampered file is what the phone now stores').toContain('HACKED ');
  return tampered.seq;
}

/** Exercise the real stopped-device tamper on an already established session. */
export async function expectAndroidTamperReported(
  user: AndroidUser,
  hubGunUrl: string,
  onRelaunch: (relaunched: AndroidUser) => void,
): Promise<void> {
  const aliceId = await userId(user.window);
  await expectTamperReported({ id: `Alice (${user.deviceSerial})`, runtime: 'android-webview', page: user.window }, async (deviceId) => {
    // Force-stop takes the WebView and the node's foreground service down together.
    await closeAndroidUser(user);
    const seq = await tamperOnPhone(user.deviceSerial, deviceId);
    const relaunched = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: user.deviceSerial });
    onRelaunch(relaunched);
    await waitForAppReady(relaunched.window, 150_000);
    expect(await userId(relaunched.window)).toBe(aliceId);
    return { page: relaunched.window, seq };
  });
}
