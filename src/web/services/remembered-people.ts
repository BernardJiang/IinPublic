import type { MapPresenceDot } from '../../shared/map-dots';

/** The hub's list changes slowly, and up to 498 people are too much to ask for at every pan. */
const ASK_AGAIN_MS = 5 * 60_000;
const RETRY_MS = 30_000;

/** The first people seen, kept for the map while few are online. Answers at once with what it has after the first time. */
export class RememberedPeople {
  private people: MapPresenceDot[] = [];
  private askAt = 0;

  constructor(private readonly load: () => Promise<MapPresenceDot[]> | undefined, private readonly now: () => number = Date.now) {}

  /** Those already loaded, without me. */
  known(selfUserId?: string): MapPresenceDot[] {
    return this.people.filter((person) => person.userId !== selfUserId);
  }

  async get(selfUserId?: string): Promise<MapPresenceDot[]> {
    if (this.now() < this.askAt) return this.known(selfUserId);
    this.askAt = this.now() + ASK_AGAIN_MS;
    try {
      this.people = (await this.load()) ?? [];
    } catch {
      // Offline, or an older hub without this list: keep what we have.
      this.askAt = this.now() + RETRY_MS;
    }
    return this.known(selfUserId);
  }
}
