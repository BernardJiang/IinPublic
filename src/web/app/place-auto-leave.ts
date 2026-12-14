/**
 * Leaving a Place on its own (owner decision 2026-12-13; design doc "Places in v3"). Entering stays
 * my own tap. I leave back to Nearby when:
 * - I walk away: I entered while physically at the Place and my fix has been outside its area for
 *   `awayMs` (a visitor from afar is never removed for distance);
 * - I go idle: the app was in the background for `idleMs`; it returns to Nearby when it comes back.
 */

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

/**
 * Run the rules against the page: a periodic location check and the visibility events. `leave`
 * returns me to Nearby and says why. Returns a stop function.
 */
export function installPlaceAutoLeave(deps: {
  currentPlaceId: () => string | null;
  atPlace: (placeId: string) => boolean;
  leave: (placeId: string, reason: PlaceLeaveReason) => void;
  limits?: { awayMs: number; idleMs: number; checkMs: number };
}): () => void {
  const limits = deps.limits ?? testLimits() ?? { awayMs: PLACE_AWAY_MS, idleMs: PLACE_IDLE_MS, checkMs: PLACE_AWAY_CHECK_MS };
  const rules = new PlaceAutoLeave(limits);
  const sync = (): string | null => {
    const placeId = deps.currentPlaceId();
    rules.observeScope(placeId, () => (placeId ? deps.atPlace(placeId) : false));
    return placeId;
  };
  const act = (placeId: string | null, reason: PlaceLeaveReason | null): void => {
    if (!placeId || !reason) return;
    rules.left();
    deps.leave(placeId, reason);
  };
  const timer = setInterval(() => {
    const placeId = sync();
    if (placeId) act(placeId, rules.observeLocation(deps.atPlace(placeId), Date.now()));
  }, limits.checkMs);
  const onVisibility = (): void => {
    const placeId = sync();
    act(placeId, rules.observeVisibility(document.visibilityState === 'visible', Date.now()));
  };
  document.addEventListener('visibilitychange', onVisibility);
  sync();
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** Dev/test builds: journeys shorten the times with `?e2e_place_leave=<awayMs>,<idleMs>,<checkMs>`. */
function testLimits(): { awayMs: number; idleMs: number; checkMs: number } | null {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('e2e_place_leave');
  const [awayMs, idleMs, checkMs] = (raw ?? '').split(',').map(Number);
  return awayMs && idleMs && checkMs ? { awayMs, idleMs, checkMs } : null;
}

/** The notice saying why I am back in Nearby. */
export function placeLeftNotice(reason: PlaceLeaveReason, placeName: string, text: (key: 'placeLeftAway' | 'placeLeftIdle') => string): string {
  return text(reason === 'away' ? 'placeLeftAway' : 'placeLeftIdle').replace('{place}', placeName);
}
