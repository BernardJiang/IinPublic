import { createCoreHandler } from '../core-handler';
import { hostDeviceGraphNodeStore } from '../device-graph/node-store';
import { seaGraphCrypto } from '../device-graph/sync/sea-crypto';
import { gunGraphStore } from '../graph-store';

type DeviceCoreOptions = {
  gun: unknown;
  sea: Parameters<typeof seaGraphCrypto>[0];
  randomBytes: (length: number) => Uint8Array;
  storageUsage: () => Promise<number | undefined>;
  freshDevice: boolean;
  allowTestOverrides: boolean;
  logTimings: boolean;
  /** When this device was restored from a backup file (`GraphSync` `restoredAt`). */
  restoredAt?: number | undefined;
} & (
  | { host: 'web-worker'; storeTouched: () => boolean }
  | { host: 'app-node' }
);

/** One Gun, one graph cache and one command handler per device core, including after erase.
 * The host selects policy at construction. A request cannot enable private history on the web.
 * A browser collection miss gets a second read while IndexedDB warms up. Disk misses are final.
 */
export function createHostedCore(options: DeviceCoreOptions) {
  const { gun, sea, randomBytes, storageUsage, freshDevice, allowTestOverrides, logTimings } = options;
  const native = options.host === 'app-node';
  return createCoreHandler(gunGraphStore(gun, native ? { missWaitMs: 0 } : {}), {
    freshDevice, allowTestOverrides, logTimings,
    ...(native ? {} : { storeTouched: options.storeTouched }),
    deviceGraph: {
      gun, randomBytes, storageUsage,
      allowLocationTrack: native,
      ...(options.restoredAt === undefined ? {} : { restoredAt: options.restoredAt }),
      nodeStore: hostDeviceGraphNodeStore(gun, { cacheInRam: true }),
      crypto: seaGraphCrypto(sea, randomBytes),
      log: (message) => console.warn(message),
    },
  });
}
