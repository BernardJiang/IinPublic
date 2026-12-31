import dns from 'dns';

/**
 * Remembers where our address and relay servers are (STUN, TURN). Their names are looked up for every
 * connection, and a phone that has just left its Wi-Fi asks through the network that is gone: the answer
 * took 5.3 s, and the new connection waited for it (PH-1, 2026-12-31, native-app/65). A name that was
 * found before is taken from memory when the answer is late; the late answer is remembered for next time.
 */
export const LOOKUP_PATIENCE_MS = 300;

const servers = new Set<string>();
const known = new Map<string, dns.LookupAddress>();
let installed = false;

/** `stun:name:port`, `turn:name:port?transport=tcp`. */
export function rememberServer(url: string): void {
  const name = /^(?:stun|turn)s?:([^:?]+)/i.exec(url)?.[1];
  if (name) servers.add(name);
}

/** werift asks through `dns.promises.lookup`; all other names go through unchanged. */
export function installServerAddresses(): void {
  if (installed) return;
  installed = true;
  const lookup = dns.promises.lookup.bind(dns.promises) as (name: string, options?: unknown) => Promise<unknown>;
  const remembering = async (name: string, options?: unknown): Promise<unknown> => {
    const { all, family = 0 } = (typeof options === 'number' ? { family: options } : options ?? {}) as { all?: boolean; family?: number | string };
    if (!servers.has(name) || all) return lookup(name, options);
    const key = `${name} ${family}`;
    const answer = lookup(name, options).then((found) => { known.set(key, found as dns.LookupAddress); return found; });
    const before = known.get(key);
    if (!before) return answer;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(before), LOOKUP_PATIENCE_MS); });
    try { return await Promise.race([answer.catch(() => before), late]); } finally { clearTimeout(timer); }
  };
  (dns.promises as { lookup: unknown }).lookup = remembering;
}
