import { isNearbyCardLive, parseNearbyCard, verifyNearbyCard, type NearbyCard } from '../shared/nearby-v3-card';
import { isPrivateIpv4 } from '../shared/nearby-offline';
import { hubTime } from '../shared/hub-time';

/** What the phone's radios hear now (`NearbyOfflineService`). */
export type NearbySightings = {
  /** People heard over Wi-Fi, Bluetooth or Wi-Fi Direct whom my list can name. */
  pubs: string[];
  /** Phones I can call directly (same Wi-Fi, or the owner of my Wi-Fi Direct group), named or not. */
  phones: Array<{ url: string; pub?: string }>;
};

export type NearbyClosePeoplePorts = {
  /** My signed card for the scope I am in, or null while I am in none (or hidden). */
  ownCard: () => NearbyCard | null;
  maxLifetimeMs: () => number;
  /** The search runs and the user lets it use this radio. */
  open: (via: 'lan' | 'wifi-direct') => boolean;
  needsCard: (pub: string | undefined) => boolean;
  /** A verified card, straight from the phone it belongs to. */
  onCard: (card: NearbyCard) => void;
  /** `pubs()` changed. */
  changed: () => void;
  log: (message: string) => void;
  verify?: (card: NearbyCard, now: number) => Promise<boolean>;
  fetch?: typeof fetch;
  now?: () => number;
};

export const LOCAL_CARD_PATH = '/api/local/card';
/** Somebody not heard for this long is no longer close by (a Bluetooth beacon has gaps). */
const HOLD_MS = 6 * 60_000;
/** The next visit to a phone that gave me its card; comes before `HOLD_MS` is over. */
const REFRESH_MS = 4 * 60_000;
const RETRY_MIN_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;
const VISIT_TIMEOUT_MS = 5_000;
const VISITS_AT_ONCE = 4;
const MAX_ANSWER_BYTES = 16_384;
const MAX_PEOPLE = 498;
const MAX_PHONES = 1_024;
/** Visits I answer in a minute: from one phone, and from all of them. */
const ANSWERS_PER_PHONE = 6;
const ANSWERS_IN_ALL = 120;

/**
 * Who is close by (NEAR-1, owner 2026-12-28): the people this phone reaches directly over its own
 * radios. They belong on its Nearby list whatever point they publish. It stays on this phone: it is
 * not shown, no position is made of it, and neither the hub nor other people are told.
 *
 * A radio signal names nobody I do not know. So with a phone I can call, but cannot name, I swap
 * cards directly, phone to phone: the same signed card everybody in Nearby gets from me.
 */
export class NearbyClosePeople {
  /** pub → when they stop counting as close by. */
  private readonly until = new Map<string, number>();
  /** pub → the card I took from them last: both phones call at once, and one card is enough. */
  private readonly taken = new Map<string, string>();
  private readonly visits = new Map<string, { nextAt: number; failures: number }>();
  private waiting: string[] = [];
  private visiting = 0;
  private answered: { minute: number; all: number; byPhone: Map<string, number> } = { minute: 0, all: 0, byPhone: new Map() };
  private generation = 0;

  constructor(private readonly ports: NearbyClosePeoplePorts) {}

  pubs(): string[] {
    const now = this.now();
    return [...this.until].filter(([, until]) => until > now).map(([pub]) => pub);
  }

  heard(sightings: NearbySightings): void {
    const before = this.pubs().sort().join();
    this.dropGone();
    for (const pub of sightings.pubs) this.keep(pub);
    if (this.pubs().sort().join() !== before) this.ports.changed();
    for (const { url, pub } of sightings.phones) if (this.ports.needsCard(pub)) this.visit(url);
  }

  /** The search stopped (hidden, switched off, another room): nobody is close by. */
  clear(): void {
    this.generation += 1;
    this.visits.clear();
    this.taken.clear();
    this.waiting = [];
    if (!this.until.size) return;
    this.until.clear();
    this.ports.changed();
  }

  /** Another phone's visit: its card for mine, or null (hidden, elsewhere, not a phone near me, too many). */
  async answer(body: unknown, remoteAddress: string): Promise<{ card: NearbyCard } | null> {
    const address = remoteAddress.replace(/^::ffff:/, '');
    if (!isPrivateIpv4(address) || !this.ports.open(viaOf(address)) || !this.ports.ownCard() || !this.admit(address)) return null;
    const generation = this.generation;
    const card = await this.accept((body as { card?: unknown } | null)?.card);
    const own = this.ports.ownCard();
    if (!card || !own || generation !== this.generation || card.scope !== own.scope) return null;
    this.take(card);
    return { card: own };
  }

  private visit(url: string): void {
    const address = cardAddress(url);
    if (!address || (this.visits.get(address)?.nextAt ?? 0) > this.now() || this.waiting.includes(address)) return;
    if (!this.visits.has(address) && this.visits.size >= MAX_PHONES) this.visits.delete(this.visits.keys().next().value!);
    this.visits.set(address, { failures: 0, ...this.visits.get(address), nextAt: Infinity });
    this.waiting.push(address);
    this.pump();
  }

  private pump(): void {
    while (this.visiting < VISITS_AT_ONCE && this.waiting.length) {
      const address = this.waiting.shift()!;
      const generation = this.generation;
      this.visiting += 1;
      void this.swap(address, generation).catch(() => false).then((ok) => {
        this.visiting -= 1;
        if (generation === this.generation) {
          const failures = ok ? 0 : (this.visits.get(address)?.failures ?? 0) + 1;
          const wait = ok ? REFRESH_MS : Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** (failures - 1));
          this.visits.set(address, { failures, nextAt: this.now() + wait });
        }
        this.pump();
      });
    }
  }

  private async swap(address: string, generation: number): Promise<boolean> {
    const own = this.ports.ownCard();
    if (!own || !this.ports.open(viaOf(new URL(address).hostname))) return false;
    const res = await (this.ports.fetch ?? fetch)(address, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ card: own }),
      redirect: 'error',
      signal: AbortSignal.timeout(VISIT_TIMEOUT_MS),
    });
    if (!res.ok) { await res.body?.cancel().catch(() => undefined); return false; }
    const card = await this.accept((JSON.parse(await shortText(res)) as { card?: unknown })?.card);
    if (!card || generation !== this.generation || card.scope !== this.ports.ownCard()?.scope) return false;
    this.take(card);
    return true;
  }

  private take(card: NearbyCard): void {
    const known = (this.until.get(card.pub) ?? 0) > this.now();
    this.keep(card.pub);
    if (!known) this.ports.log(`[nearby-close] ${card.userId.slice(0, 8)} is close by: card swapped directly`);
    if (known && this.taken.get(card.pub) === card.issuedAt) return;
    this.taken.set(card.pub, card.issuedAt);
    this.ports.onCard(card);
  }

  private async accept(value: unknown): Promise<NearbyCard | null> {
    const card = parseNearbyCard(value);
    const own = this.ports.ownCard();
    const now = this.now();
    if (!card || !own || card.pub === own.pub || card.scope !== own.scope || !isNearbyCardLive(card, now)) return null;
    const valid = this.ports.verify
      ? await this.ports.verify(card, now)
      : (await verifyNearbyCard(card, { maxLifetimeMs: this.ports.maxLifetimeMs(), now: new Date(now) })).ok;
    return valid ? card : null;
  }

  private keep(pub: string): void {
    this.until.delete(pub);
    this.until.set(pub, this.now() + HOLD_MS);
    while (this.until.size > MAX_PEOPLE) this.until.delete(this.until.keys().next().value!);
  }

  private dropGone(): void {
    const now = this.now();
    for (const [pub, until] of this.until) if (until <= now) this.until.delete(pub);
    for (const pub of this.taken.keys()) if (!this.until.has(pub)) this.taken.delete(pub);
  }

  private admit(address: string): boolean {
    const minute = Math.floor(this.now() / 60_000);
    if (this.answered.minute !== minute) this.answered = { minute, all: 0, byPhone: new Map() };
    const mine = this.answered.byPhone.get(address) ?? 0;
    if (this.answered.all >= ANSWERS_IN_ALL || mine >= ANSWERS_PER_PHONE) return false;
    this.answered.all += 1;
    this.answered.byPhone.set(address, mine + 1);
    return true;
  }

  private now(): number { return this.ports.now?.() ?? hubTime(); }
}

/** Android's Wi-Fi Direct groups are always 192.168.49.0/24. */
function viaOf(address: string): 'lan' | 'wifi-direct' {
  return address.startsWith('192.168.49.') ? 'wifi-direct' : 'lan';
}

/** Where a phone found at `url` takes cards; null for anything but a phone on a private network. */
function cardAddress(url: string): string | null {
  try {
    const { protocol, hostname, origin } = new URL(url);
    return protocol === 'http:' && isPrivateIpv4(hostname) ? `${origin}${LOCAL_CARD_PATH}` : null;
  } catch {
    return null;
  }
}

async function shortText(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) { await reader.cancel().catch(() => undefined); throw new Error('answer too long'); }
    chunks.push(value);
  }
}
