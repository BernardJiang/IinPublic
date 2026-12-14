/** A page holds its client lease until it closes. Serialize registration with erasure
 * so a new tab cannot attach between the last-client check and storage deletion. */
const REGISTRATION = 'iinpublic-device-core-registration';
const PREFIX = 'iinpublic-core-client:';
const localLeases = new Set<string>();

export class OtherDeviceTabOpen extends Error {
  constructor() { super('Close other IinPublic tabs before erasing this device.'); }
}

export async function registerDeviceClient(name: string, ready: (release: () => void) => void): Promise<void> {
  await navigator.locks.request(REGISTRATION, () => new Promise<void>((resolve, reject) => {
    void navigator.locks.request(name, async () => {
      await new Promise<void>((release) => {
        localLeases.add(name);
        ready(() => { localLeases.delete(name); release(); });
        resolve();
      });
    }).catch(reject);
  }));
}

export function newClientLease(): string { return PREFIX + crypto.randomUUID(); }

export async function withExclusiveErase(erase: () => Promise<void>): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks?.query) return erase();
  await locks.request(REGISTRATION, async () => {
    const { held } = await locks.query();
    if (held?.some(({ name }) => name?.startsWith(PREFIX) && !localLeases.has(name))) {
      throw new OtherDeviceTabOpen();
    }
    await erase();
  });
}
