/**
 * The WebView can outlive the node's erase, especially if IndexedDB deletion
 * needs a retry. Old pollers must not treat the new host as a node restart
 * and send the previous identity back to it. Both transports use this guard.
 */
let generation = 0;

export function retireNativeDeviceSession(): void {
  generation++;
}

export function nativeDeviceSessionGuard(): () => void {
  const mine = generation;
  return () => {
    if (mine !== generation) throw new RetiredDeviceSession('Device session retired');
  };
}

export class RetiredDeviceSession extends Error {}
