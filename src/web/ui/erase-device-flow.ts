import { showEraseDeviceDialog } from './erase-device-dialog';
import { givenDeviceName, type LinkedDeviceRow } from './linked-devices-dialog';
import { eraseDevice } from '../services/device-wipe';
import type { HandoffCategory } from '../../shared/device-handoff';
import { appStorage } from '../services/core-storage';

export type EraseDeviceFlowDeps = {
  t: (key: string) => string;
  identityLinkUnlinker?: ((pub: string) => Promise<'removed' | 'revocation-pending'>) | undefined;
  /** Erases everything but who I am (FEAT-14); absent while there is no identity to keep. */
  eraseKeepingId?: ((revokeLinks: () => Promise<void>) => Promise<void>) | undefined;
  /** Takes back what the server shows of me, before everything is erased. */
  takeBackPublic?: (() => Promise<void>) | undefined;
  deviceHandoffSync?: ((toPub: string, progress: (category: HandoffCategory) => void) => Promise<void>) | undefined;
};

export function openEraseDeviceDialog(deps: EraseDeviceFlowDeps): void {
  let linked: LinkedDeviceRow[] = [];
  try {
    const arr = JSON.parse(appStorage.getItem('iinpublic_linked_devices') || '[]');
    // Only graph-verified active links are eligible sync/revocation targets.
    // Historical Removed/Invalid rows must not imply a receiver is available.
    linked = Array.isArray(arr)
      ? arr.filter((row: LinkedDeviceRow) => row.state === 'linked')
      : [];
  } catch {
    linked = [];
  }
  const revokeLinks = async (): Promise<void> => {
    if (deps.identityLinkUnlinker) {
      for (const r of linked) await deps.identityLinkUnlinker(r.pub).catch(() => {});
    }
  };
  showEraseDeviceDialog({
    text: (key: string, fallback?: string) => {
      const value = deps.t(key);
      return value && value !== key ? value : (fallback ?? key);
    },
    hasLinkedDevice: linked.length > 0,
    ...(givenDeviceName(linked[0]) ? { linkedDeviceName: givenDeviceName(linked[0]) } : {}),
    onErase: async () => { await eraseDevice({ revokeLinks, ...(deps.takeBackPublic ? { takeBackPublic: deps.takeBackPublic } : {}) }); },
    ...(deps.eraseKeepingId ? { onEraseKeepingId: () => deps.eraseKeepingId!(revokeLinks) } : {}),
    ...(deps.deviceHandoffSync && linked[0]?.pub
      ? { onSyncFirst: (progress: (category: HandoffCategory) => void) =>
          deps.deviceHandoffSync!(linked[0].pub, progress) }
      : {}),
  });
}
