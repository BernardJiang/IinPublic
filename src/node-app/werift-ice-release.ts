/**
 * werift 0.24.4: closing a peer connection while ICE is still checking leaves its `connect()`
 * waiting forever (OPEN-125). `Connection.close()` posts one ICE_FAILED to wake `connect()`, but
 * `connect()` waits in `while (checkList.length > 0 && res === ICE_FAILED) res = await
 * checkListState.get()`, and `close()` never empties `checkList`, so it takes that result, loops
 * and waits again. The suspended call keeps the closed connection and everything under it
 * (transports, candidates, SDP, events): on a phone, every connection attempt that timed out while
 * checking (Nearby swaps, unreachable people) stayed in memory, ~25 in 160 idle minutes.
 *
 * Installed once: `close()` on a connection still checking first settles its pending checks and
 * empties the list, so the woken `connect()` leaves its loop and fails as a closed attempt should.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const INSTALLED = Symbol.for('iinpublic.weriftIceRelease');

export function installWeriftIceRelease(Connection: any): void {
  const proto = Connection?.prototype;
  if (!proto || typeof proto.close !== 'function' || proto[INSTALLED]) return;
  proto[INSTALLED] = true;
  const originalClose = proto.close;
  proto.close = function close(this: any, ...args: unknown[]) {
    if (Array.isArray(this.checkList) && !this.checkListDone && this.checkList.length > 0) {
      for (const check of this.checkList) check?.handle?.resolve?.();
      this.checkList = [];
    }
    return originalClose.apply(this, args);
  };
}
