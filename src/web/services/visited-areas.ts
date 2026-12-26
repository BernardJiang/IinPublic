import type { MapPresenceDot } from '../../shared/map-dots';
import { publicLocationContains, type PublicLocation } from '../../shared/public-location';

/** The hub's list changes slowly: not asked for at every pan. */
const ASK_AGAIN_MS = 5 * 60_000;
const RETRY_MS = 30_000;

/** Cities in which someone once appeared, marked on the map while few people are online. */
export class VisitedAreas {
  private areas: PublicLocation[] = [];
  private askAt = 0;

  constructor(private readonly load: () => Promise<PublicLocation[]> | undefined, private readonly now: () => number = Date.now) {}

  known(): PublicLocation[] {
    return this.areas;
  }

  async get(): Promise<PublicLocation[]> {
    if (this.now() < this.askAt) return this.areas;
    this.askAt = this.now() + ASK_AGAIN_MS;
    try {
      this.areas = (await this.load()) ?? [];
    } catch {
      // Offline, or an older hub without this list: keep what we have.
      this.askAt = this.now() + RETRY_MS;
    }
    return this.areas;
  }
}

/** A city where I see someone online needs no mark. */
export function areasWithoutPeople(areas: readonly PublicLocation[], dots: readonly MapPresenceDot[], selfUserId?: string): PublicLocation[] {
  return areas.filter((area) => !dots.some((dot) => dot.userId !== selfUserId && publicLocationContains(area, dot)));
}
