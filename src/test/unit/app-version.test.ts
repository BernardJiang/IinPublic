import { readFileSync } from 'node:fs';
import { APP_VERSION, isAcceptedPeerVersion, isComparableVersion, MIN_PEER_APP_VERSION } from '../../shared/app-version';
import { readNativeHostInfo } from '../../web/ui/native-host-info';

describe('app version', () => {
  it('is the version in package.json, and what this app says about itself', () => {
    expect(APP_VERSION).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
    const saved = process.env.IINPUBLIC_APP_VERSION;
    delete process.env.IINPUBLIC_APP_VERSION;
    try {
      // The phone's node has no such variable: until 1.0.504 it called itself "web".
      expect(readNativeHostInfo().version).toBe(APP_VERSION);
    } finally {
      if (saved !== undefined) process.env.IINPUBLIC_APP_VERSION = saved;
    }
  });

  it('talks to this version and to the oldest accepted one', () => {
    for (const version of [APP_VERSION, MIN_PEER_APP_VERSION, '1.0.1000', '1.1.0', '2.0']) expect(isAcceptedPeerVersion(version)).toBe(true);
  });

  it('refuses older apps and those that do not say how old they are', () => {
    for (const version of ['1.0.499', '1.0.398', '0.9.999', 'web', '', undefined, null, 5, '1.0.504-debug', '9'.repeat(40)]) {
      expect(isAcceptedPeerVersion(version)).toBe(false);
    }
    expect(isComparableVersion('web')).toBe(false);
  });
});
