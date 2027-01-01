/**
 * The time devices agree on. A card for Nearby, a knock, a link signal and a greeting are signed with the time and
 * count for minutes only, so two devices whose clocks differ by more refuse each other, and nobody is told (BUG-57).
 * Device clocks are off by seconds to hours; the hub's is right and comes with each of its answers.
 *
 * Use `hubTime()` only for what others check now, or what I check of theirs. What this device keeps for itself, and
 * what people read, stays with the device's own clock. Without a hub it is the device's own clock too.
 */
export const HUB_TIME_HEADER = 'x-iinpublic-time';

/** A clock this close to the hub's is left alone: most are, and for them nothing changes. */
const CLOSE_ENOUGH_MS = 2_000;
/** An answer that took longer says too little about when the hub wrote its time (a held line, a phone that slept). */
const TELLING_ANSWER_MS = 10_000;

let offsetMs = 0;

export function hubTime(): number {
  return Date.now() + offsetMs;
}

export function hubDate(): Date {
  return new Date(hubTime());
}

/** Compare my clock with the time in an answer to a request I sent at `askedAt` (by my own clock). */
export function learnHubTime(response: { headers?: { get(name: string): string | null } }, askedAt: number): void {
  const said = Number(response.headers?.get(HUB_TIME_HEADER));
  const now = Date.now();
  if (!(said > 0) || now < askedAt || now - askedAt > TELLING_ANSWER_MS) return;
  // The hub wrote it between my question and now. If that fits what I know, nothing changes: the offset must not
  // follow every slow answer, or a card signed later could look older than the one before it.
  const asISeeIt = said - offsetMs;
  if (asISeeIt >= askedAt - CLOSE_ENOUGH_MS && asISeeIt <= now + CLOSE_ENOUGH_MS) return;
  const offset = Math.round(said - (askedAt + now) / 2);
  offsetMs = Math.abs(offset) <= CLOSE_ENOUGH_MS ? 0 : offset;
  console.info(`[clock] this device's clock is ${Math.abs(offsetMs) / 1000} s ${offsetMs < 0 ? 'ahead' : offsetMs > 0 ? 'behind' : 'apart: right again'}`);
}

export function forgetHubTimeForTest(): void {
  offsetMs = 0;
}
