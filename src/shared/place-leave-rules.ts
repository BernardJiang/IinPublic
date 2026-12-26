/**
 * When I leave a Place without a tap (owner decision 2026-12-13; design doc "Places in v3"): I walked away, or the
 * app was idle. The window follows these rules while it is open, a phone's node while it is not.
 */
import { LocationPrivacy } from './location';
import { haversineMilesBetween } from './talk-intake-filters';

type Point = { latitude: number; longitude: number };

/** The Place's pin is in the same blurred area as this fix: I am at the Place, not visiting from afar. */
export function isAtPlace(fix: Point, pin: Point): boolean {
  const region = ({ latitude, longitude }: Point) => LocationPrivacy.blurLocation({ latitude, longitude, accuracy: 0, timestamp: new Date(0) }).region;
  return region(fix) === region(pin);
}

/** This fix says I am no longer at the Place; one too vague to tell (a cell tower's) does not. */
export function isAwayFromPlace(fix: Point & { accuracy?: number }, pin: Point): boolean {
  return !isAtPlace(fix, pin) && haversineMilesBetween(fix, pin) * 1_609.34 > (fix.accuracy ?? 0);
}

export const PLACE_AWAY_MS = 5 * 60_000;
export const PLACE_IDLE_MS = 30 * 60_000;
/** How often the walk-away rule re-reads where I am. */
export const PLACE_AWAY_CHECK_MS = 30_000;

export type PlaceLeaveReason = 'away' | 'idle';

/** The rules alone, fed with times and observations, so they test without timers or a page. */
export class PlaceAutoLeave {
  private placeId: string | null = null;
  private enteredAtPlace = false;
  private awaySince: number | null = null;
  private hiddenSince: number | null = null;

  constructor(private readonly limits: { awayMs: number; idleMs: number } = { awayMs: PLACE_AWAY_MS, idleMs: PLACE_IDLE_MS }) {}

  /** Where I am now: a Place id, or null for Nearby or anything else. `atPlace` is read once at entry. */
  observeScope(placeId: string | null, atPlace: () => boolean): void {
    if (placeId === this.placeId) return;
    this.placeId = placeId;
    this.enteredAtPlace = placeId ? atPlace() : false;
    this.awaySince = null;
  }

  leavesByWalking(placeId: string): boolean { return this.placeId === placeId && this.enteredAtPlace; }

  /** A location check while in the Place; returns 'away' once I have been away long enough. */
  observeLocation(atPlace: boolean, now: number): PlaceLeaveReason | null {
    if (!this.placeId || !this.enteredAtPlace) return null;
    if (atPlace) {
      this.awaySince = null;
      return null;
    }
    this.awaySince ??= now;
    return now - this.awaySince >= this.limits.awayMs ? 'away' : null;
  }

  /** The app went to the background or came back; returns 'idle' on a return after a long absence. */
  observeVisibility(visible: boolean, now: number): PlaceLeaveReason | null {
    if (!visible) {
      this.hiddenSince ??= now;
      return null;
    }
    const since = this.hiddenSince;
    this.hiddenSince = null;
    return this.placeId && since !== null && now - since >= this.limits.idleMs ? 'idle' : null;
  }

  /** Forget the Place once I have left it. */
  left(): void {
    this.placeId = null;
    this.enteredAtPlace = false;
    this.awaySince = null;
  }
}
