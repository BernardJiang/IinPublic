/**
 * A hub does not pass on reads of WebRTC signalling frames (`p2p-signal/...`) to its other peers.
 *
 * Gun's mesh relays every read it receives to every other connected peer, so each phone asked the
 * hub for a frame of its own pair and the hub asked all the phones: three idle phones each got the
 * same 113–345 signalling reads a minute, for links they were not part of, and each read its disk
 * for them (OPEN-124, 2026-12-13). Frames are written to the hub, which keeps them in memory for
 * their lifetime (`gun-signal-sweep.ts`) and answers from there; a frame the hub no longer has is
 * expired, and no phone has it either. Answers (`@`) and writes are untouched.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export function isSignalRead(msg: any): boolean {
  if (!msg || typeof msg !== 'object' || !msg.get || msg.put !== undefined || msg['@']) return false;
  const soul = msg.get['#'];
  return typeof soul === 'string' && (soul === 'p2p-signal' || soul.startsWith('p2p-signal/'));
}

/** Install on a hub's Gun (not a phone node): signalling reads go to no peer. Returns how many were held back so far. */
export function stopRelayingSignalReads(gun: any): () => number {
  const mesh = gun?._?.opt?.mesh;
  let held = 0;
  if (!mesh || typeof mesh.say !== 'function' || mesh.signalReadsHeld) return () => held;
  const say = mesh.say;
  mesh.say = function (this: unknown, msg: any, peer: any, ...rest: unknown[]) {
    if (isSignalRead(msg)) {
      held += 1;
      return false;
    }
    return say.call(this, msg, peer, ...rest);
  };
  mesh.signalReadsHeld = () => held;
  return () => held;
}
