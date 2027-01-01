import type { ActiveExchangeRoom } from '../../shared/active-exchange-room';
import { PLACE_AWAY_CHECK_MS, PLACE_AWAY_MS, PLACE_IDLE_MS, PlaceAutoLeave, type PlaceLeaveReason } from '../../shared/place-leave-rules';
import type { LocationPlan } from '../../peer-host/protocol';

/**
 * Leaving a Place on its own (owner decision 2026-12-13; design doc "Places in v3"). Entering stays
 * my own tap. I leave back to Nearby when:
 * - I walk away: I entered while physically at the Place and my fix has been outside its area for
 *   `awayMs` (a visitor from afar is never removed for distance);
 * - I go idle: the app was in the background for `idleMs`; it returns to Nearby when it comes back.
 */

export { PlaceAutoLeave, type PlaceLeaveReason } from '../../shared/place-leave-rules';

const SAID_ONCE_MS = 10_000;

type PlaceWatch = {
  stop: () => void;
  /** The room changed: note whether I am at the Place I enter. */
  look: () => void;
  /** Leave this Place now (the node saw me walk away while no window was open). */
  left: (placeId: string) => void;
  /** The Place I leave by walking away; the node follows this rule while no window shows the app. */
  walkAway: () => { placeId: string; awayMs: number } | null;
};

/**
 * Run the rules against the page: a periodic location check and the visibility events. `leave`
 * returns me to Nearby and says why.
 */
export function installPlaceAutoLeave(deps: {
  currentPlaceId: () => string | null;
  atPlace: (placeId: string) => boolean;
  leave: (placeId: string, reason: PlaceLeaveReason) => void;
  limits?: { awayMs: number; idleMs: number; checkMs: number };
}): PlaceWatch {
  const limits = deps.limits ?? testLimits() ?? { awayMs: PLACE_AWAY_MS, idleMs: PLACE_IDLE_MS, checkMs: PLACE_AWAY_CHECK_MS };
  const rules = new PlaceAutoLeave(limits);
  /** The Place I was just taken out of: the node and the page may both notice, within moments. */
  let justLeft = { placeId: '', at: -Infinity };
  const sync = (): string | null => {
    const placeId = deps.currentPlaceId();
    rules.observeScope(placeId, () => (placeId ? deps.atPlace(placeId) : false));
    return placeId;
  };
  const act = (placeId: string | null, reason: PlaceLeaveReason | null): void => {
    if (!placeId || !reason || (placeId === justLeft.placeId && Date.now() - justLeft.at < SAID_ONCE_MS)) return;
    justLeft = { placeId, at: Date.now() };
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
  return {
    stop: () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    },
    look: () => { sync(); },
    left: (placeId) => { if (sync() === placeId) act(placeId, 'away'); },
    walkAway: () => {
      const placeId = deps.currentPlaceId();
      return placeId && rules.leavesByWalking(placeId) ? { placeId, awayMs: limits.awayMs } : null;
    },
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

/** Leaving a Place without a tap, for the app: the page's own rules, and what the node saw while the app was closed. */
export class PlaceLeaving {
  private watch: PlaceWatch | null = null;
  /** The node's word that came before this window was in a room. */
  private told: string | null = null;

  constructor(private readonly deps: {
    currentPlaceId: () => string | null;
    atPlace: (placeId: string) => boolean;
    here: () => { latitude: number; longitude: number; accuracy?: number } | null | undefined;
    place: (placeId: string) => { name?: string; location?: { latitude: number; longitude: number } } | undefined;
    text: (key: 'placeLeftAway' | 'placeLeftIdle') => string;
    toNearby: (notice: string) => void;
  }) {}

  start(): void {
    const { currentPlaceId, atPlace, place, text, toNearby } = this.deps;
    this.watch = installPlaceAutoLeave({
      currentPlaceId, atPlace, leave: (placeId, reason) => toNearby(placeLeftNotice(reason, place(placeId)?.name ?? '', text)),
    });
    if (this.told) this.watch.left(this.told);
    this.told = null;
  }

  look(): void { this.watch?.look(); }

  leftWhileClosed(placeId: string): void {
    if (this.watch) this.watch.left(placeId); else this.told = placeId;
  }

  /** What the node needs to follow the walk-away rule itself. */
  forNode(nearbyRoom: () => ActiveExchangeRoom): Pick<LocationPlan, 'place'> {
    const leaving = this.watch?.walkAway();
    const pin = leaving ? this.deps.place(leaving.placeId)?.location : undefined;
    if (!leaving || !pin) return {};
    const at = this.deps.here();
    return { place: {
      id: leaving.placeId, latitude: pin.latitude, longitude: pin.longitude, awayMs: leaving.awayMs, nearbyRoom: nearbyRoom(),
      here: at ? { latitude: at.latitude, longitude: at.longitude, ...(at.accuracy ? { accuracy: at.accuracy } : {}) } : null,
    } };
  }
}
