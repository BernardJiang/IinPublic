/**
 * werift 0.24.4 asks the STUN server from every address of the device and has its offer or answer
 * ready only when each address has answered or 5 s have passed. A phone with a SIM keeps carrier
 * addresses that never get an answer (the calling network always, the mobile data one while Wi-Fi is
 * the default), so every link such a phone offered or answered started with a 5 s wait; with one on
 * each side the 10 s connect timeout was used up before the first check (BUG-2 / OPEN-126).
 *
 * Installed once: gathering waits at most STUN_WAIT_MS for the STUN answers. A later answer is not
 * lost: werift still announces the address, the session sends it on its own (trickle), and its pairs
 * already exist, because a STUN address uses the socket of the device address it belongs to. The
 * TURN relay is still waited for: werift pairs a relay only when it is ready before the checks start,
 * and two phones on mobile data meet only through it.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const INSTALLED = Symbol.for('iinpublic.weriftGatherCap');

/** A STUN round trip with its DNS lookup is well under this, on mobile data too. */
export const STUN_WAIT_MS = 1_000;

export function installWeriftGatherCap(Connection: any, stunWaitMs = STUN_WAIT_MS): void {
  const proto = Connection?.prototype;
  if (!proto || typeof proto.getCandidatePromises !== 'function' || proto[INSTALLED]) return;
  proto[INSTALLED] = true;
  const original = proto.getCandidatePromises;
  proto.getCandidatePromises = function getCandidatePromises(this: any, ...args: unknown[]): Promise<unknown>[] {
    const pending: Promise<unknown>[] = original.apply(this, args);
    // werift puts the relay's promise last, and only with a TURN server and its credentials.
    const hasRelay = !this.iceLite && this.turnServer && this.options?.turnUsername && this.options?.turnPassword;
    const relay = hasRelay ? pending[pending.length - 1] : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, stunWaitMs); });
    const capped = pending.map((one) => (one === relay ? one : Promise.race([one, waited])));
    void Promise.allSettled(capped).then(() => clearTimeout(timer));
    return capped;
  };
}
