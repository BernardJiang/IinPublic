/**
 * The device's one Gun, served to a GUI that runs none (OPEN-91 P5/P6). The GUI keeps Gun's chain
 * API through a thin client (src/web/services/remote-gun.ts) and sends each operation here; this
 * runs it on the real instance. Shared by both hosts: the native node (over loopback HTTP,
 * src/server/routes/gun-rpc-routes.ts) and the web worker (over `postMessage`, src/core/host).
 *
 *   { op: 'put' | 'once' | 'on' | 'off' | 'auth' | 'peer' | 'leave', … } → JSON answer
 *
 * A path is a list of keys from the root; a first key of '~user' means `gun.user()`. A subscription
 * (`on`) belongs to a session: its events go to that session's `emit`, and `closeSession` ends them.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { addGunPeers } from './gun-peers';
import { listenersAddedBy } from './gun-listeners';
import { cancelSharingRead } from './sharing-interests';

export type GunRpcRequest = Record<string, any> & { op: string };
export type GunRpcEmit = (event: { sub: string; data: unknown; key: string }) => void;

export type GunRpcSession = {
  emit: GunRpcEmit;
  subs: Map<string, { off: () => void }>;
};

function resolve(gun: any, path: unknown): any {
  if (!Array.isArray(path) || path.length === 0) throw new Error('path required');
  const [first, ...rest] = path.map(String);
  let ref = first === '~user' ? gun.user() : gun.get(first);
  for (const key of rest) ref = ref.get(key);
  return ref;
}

/** Gun hands callbacks live graph nodes; a copy is what crosses to the GUI. */
function plain(data: unknown): unknown {
  if (data === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(data));
  } catch {
    return null;
  }
}

export function createGunRpcSession(emit: GunRpcEmit): GunRpcSession {
  return { emit, subs: new Map() };
}

export function closeGunRpcSession(session: GunRpcSession): void {
  for (const sub of session.subs.values()) sub.off();
  session.subs.clear();
}

/** Runs one operation; `session` is needed only by `on` and `off`. */
export function runGunRpc(gun: any, body: GunRpcRequest, session?: GunRpcSession | null): Promise<any> {
  return new Promise((answer, fail) => {
    let answered = false;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    // A read's Gun listeners come off once it is answered or timed out (src/core/gun-listeners.ts);
    // on a later turn, not inside Gun's own callback loop.
    let takeOff: (() => void) | null = null;
    const reply = (value: any): void => {
      if (answered) return;
      answered = true;
      clearTimeout(fallback);
      if (takeOff) { const off = takeOff; takeOff = null; setTimeout(off, 0); }
      answer(value);
    };
    const waitForReply = (value: unknown, ms: number): void => {
      // Gun can call back before the timeout is registered.
      if (!answered) fallback = setTimeout(() => reply(value), ms);
    };
    try {
      switch (body.op) {
        case 'put': {
          if (body.waitForAck === false) {
            // Match Gun's callback-free put: submit to this device's graph, without holding
            // a loopback HTTP connection for an ack the caller never requested. Ephemeral
            // signaling writes can have no storage ack; a burst otherwise occupies every
            // WebView HTTP slot until the 8 s fallback, starving the handshake's own reads.
            resolve(gun, body.path).put(body.data);
            reply({ ok: true, queued: true });
            return;
          }
          resolve(gun, body.path).put(body.data, (ack: any) => reply({ ok: !ack?.err, err: ack?.err ? String(ack.err) : undefined }));
          // The device acks from its own storage; a missing ack is not a failed write.
          waitForReply({ ok: true }, Number(body.timeoutMs) || 8_000);
          return;
        }
        case 'once': {
          const ref = resolve(gun, body.path);
          if (body.map) {
            // `.map().once()`: every child seen within the wait, as [key, data] pairs.
            const items: Array<[string, unknown]> = [];
            const each = ref.map();
            takeOff = listenersAddedBy(each, () => each.once((data: unknown, key: string) => { items.push([key, plain(data)]); }));
            waitForReply({ ok: true, items }, Math.min(Number(body.waitMs) || 300, 5_000));
            return;
          }
          const off = listenersAddedBy(ref, () => ref.once((data: unknown, key: string) => {
            reply({ ok: true, data: plain(data), key, missing: data === undefined });
          }, body.waitMs ? { wait: Number(body.waitMs) } : undefined));
          if (answered) setTimeout(off, 0); else takeOff = off;
          waitForReply({ ok: true, data: null, missing: true }, Math.min(Number(body.timeoutMs) || 8_000, 30_000));
          return;
        }
        case 'on': {
          if (!session) throw new Error('no such stream session');
          const subId = String(body.sub);
          session.subs.get(subId)?.off();
          let event: any = null;
          let stopped = false;
          const listener = (data: unknown, key: string, _msg: unknown, ev: any) => {
            event = ev;
            if (stopped) { ev?.off?.(); return; }
            session.emit({ sub: subId, data: plain(data), key });
          };
          const ref = resolve(gun, body.path);
          const chain = body.map ? ref.map() : ref;
          // A subscription that never got an event has no `event` to call off on: take it off its chain.
          const offChain = listenersAddedBy(chain, () => chain.on(listener));
          session.subs.set(subId, { off: () => { stopped = true; cancelSharingRead(gun, listener); event?.off?.(); offChain(); } });
          reply({ ok: true });
          return;
        }
        case 'off': {
          session?.subs.get(String(body.sub))?.off();
          session?.subs.delete(String(body.sub));
          reply({ ok: true });
          return;
        }
        case 'auth': {
          // The owner's keypair, from this app's own GUI, so `~user` writes are signed here.
          gun.user().auth(body.pair, (ack: any) => reply({ ok: !ack?.err, err: ack?.err ? String(ack.err) : undefined }));
          waitForReply({ ok: true, timedOut: true }, 5_000);
          return;
        }
        case 'peer': {
          // Another phone's node (OPEN-36 offline mode: LAN or Wi-Fi Direct), found by the GUI.
          const urls = (Array.isArray(body.urls) ? body.urls : []).map(String).filter((url: string) => /^https?:\/\//.test(url));
          if (urls.length) addGunPeers(gun, urls);
          reply({ ok: true });
          return;
        }
        case 'leave':
          gun.user().leave?.();
          reply({ ok: true });
          return;
        default:
          throw new Error(`unknown op ${String(body.op)}`);
      }
    } catch (error) {
      answered = true;
      clearTimeout(fallback);
      fail(error);
    }
  });
}
