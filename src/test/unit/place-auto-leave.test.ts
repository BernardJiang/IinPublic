/**
 * @jest-environment jsdom
 *
 * Leaving a Place on its own (owner decision 2026-12-13): walk away for 5 minutes, or come back
 * after 30 minutes in the background; entering stays a tap, and a visitor from afar is never
 * removed for distance.
 */
import { PlaceAutoLeave, PlaceLeaving, installPlaceAutoLeave, placeLeftNotice } from '../../web/app/place-auto-leave';

const MIN = 60_000;

describe('Place auto-leave rules', () => {
  it('leaves after 5 minutes away when I entered while at the Place, and a return resets the clock', () => {
    const rules = new PlaceAutoLeave({ awayMs: 5 * MIN, idleMs: 30 * MIN });
    rules.observeScope('place_cafe', () => true);
    expect(rules.observeLocation(true, 0)).toBeNull();
    expect(rules.observeLocation(false, 1 * MIN)).toBeNull();
    expect(rules.observeLocation(true, 3 * MIN)).toBeNull(); // back inside: clock resets
    expect(rules.observeLocation(false, 4 * MIN)).toBeNull();
    expect(rules.observeLocation(false, 8 * MIN)).toBeNull();
    expect(rules.observeLocation(false, 9 * MIN)).toBe('away');
  });

  it('never removes a visitor from afar for distance', () => {
    const rules = new PlaceAutoLeave({ awayMs: 5 * MIN, idleMs: 30 * MIN });
    rules.observeScope('place_cafe', () => false);
    expect(rules.observeLocation(false, 0)).toBeNull();
    expect(rules.observeLocation(false, 60 * MIN)).toBeNull();
  });

  it('returns to Nearby after 30 minutes in the background, not after a short one', () => {
    const rules = new PlaceAutoLeave({ awayMs: 5 * MIN, idleMs: 30 * MIN });
    rules.observeScope('place_cafe', () => false);
    expect(rules.observeVisibility(false, 0)).toBeNull();
    expect(rules.observeVisibility(true, 10 * MIN)).toBeNull();
    expect(rules.observeVisibility(false, 20 * MIN)).toBeNull();
    expect(rules.observeVisibility(true, 50 * MIN)).toBe('idle');
  });

  it('does nothing outside a Place', () => {
    const rules = new PlaceAutoLeave({ awayMs: 5 * MIN, idleMs: 30 * MIN });
    rules.observeScope(null, () => true);
    expect(rules.observeLocation(false, 60 * MIN)).toBeNull();
    expect(rules.observeVisibility(false, 0)).toBeNull();
    expect(rules.observeVisibility(true, 60 * MIN)).toBeNull();
  });

  it('says why I am back in Nearby', () => {
    const text = (key: string) => (key === 'placeLeftAway' ? 'Left {place}: walked away' : 'Left {place}: idle');
    expect(placeLeftNotice('away', 'Cafe', text)).toBe('Left Cafe: walked away');
    expect(placeLeftNotice('idle', 'Cafe', text)).toBe('Left Cafe: idle');
  });
});

describe('Place auto-leave on the page', () => {
  let visibility: DocumentVisibilityState = 'visible';
  beforeAll(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  });
  beforeEach(() => {
    jest.useFakeTimers({ now: 0 });
    visibility = 'visible';
  });
  afterEach(() => jest.useRealTimers());

  const setVisibility = (next: DocumentVisibilityState) => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('leaves once, with the reason, when I walk away from the Place I entered there', () => {
    let at = true;
    let scope: string | null = 'place_cafe';
    const leave = jest.fn(() => { scope = null; });
    const { stop } = installPlaceAutoLeave({
      currentPlaceId: () => scope,
      atPlace: () => at,
      leave,
      limits: { awayMs: 5 * MIN, idleMs: 30 * MIN, checkMs: 30_000 },
    });
    jest.advanceTimersByTime(2 * MIN);
    at = false;
    jest.advanceTimersByTime(4 * MIN);
    expect(leave).not.toHaveBeenCalled();
    jest.advanceTimersByTime(2 * MIN);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledWith('place_cafe', 'away');
    jest.advanceTimersByTime(30 * MIN);
    expect(leave).toHaveBeenCalledTimes(1);
    stop();
  });

  it('counts as there from the moment I enter, also when I walk on before the next check', () => {
    let at = true;
    let scope: string | null = null;
    const leave = jest.fn(() => { scope = null; });
    const watch = installPlaceAutoLeave({
      currentPlaceId: () => scope,
      atPlace: () => at,
      leave,
      limits: { awayMs: 5 * MIN, idleMs: 30 * MIN, checkMs: 30_000 },
    });
    jest.advanceTimersByTime(MIN + 5_000);
    scope = 'place_cafe';
    watch.look();
    jest.advanceTimersByTime(10_000);
    at = false; // the next check comes 15 s later
    jest.advanceTimersByTime(6 * MIN);
    expect(leave).toHaveBeenCalledWith('place_cafe', 'away');
    watch.stop();
  });

  describe('what the node saw while the app was closed (BUG-6)', () => {
    const setup = (at = true) => {
      const state = { scope: 'place_cafe' as string | null, at };
      const toNearby = jest.fn();
      const leaving = new PlaceLeaving({
        currentPlaceId: () => state.scope, atPlace: () => state.at, here: () => ({ latitude: 32.71, longitude: -117.12, accuracy: 9 }),
        place: () => ({ name: 'Café', location: { latitude: 32.7, longitude: -117.1 } }),
        text: (key) => `${key} {place}`, toNearby,
      });
      return { state, toNearby, leaving };
    };

    it('takes the window out of that Place, also when it hears of it before it is in a room', () => {
      const { toNearby, leaving } = setup(false);
      leaving.leftWhileClosed('place_cafe');
      expect(toNearby).not.toHaveBeenCalled();
      leaving.start();
      expect(toNearby.mock.calls).toEqual([['placeLeftAway Café']]);
    });

    it('says it once when the page was away for long too, and never for another Place', () => {
      const { state, toNearby, leaving } = setup();
      leaving.start();
      setVisibility('hidden');
      jest.setSystemTime(31 * MIN);
      setVisibility('visible');
      leaving.leftWhileClosed('place_cafe');
      leaving.leftWhileClosed('place_cafe');
      expect(toNearby.mock.calls).toEqual([['placeLeftIdle Café']]);
      state.scope = 'place_park';
      leaving.leftWhileClosed('place_cafe');
      expect(toNearby).toHaveBeenCalledTimes(1);
      leaving.leftWhileClosed('place_park');
      expect(toNearby).toHaveBeenCalledTimes(2);
    });

    // e2e stage1/99, 2026-12-26: back in the same Place before any check had run in Nearby.
    it('takes me out again later when I went straight back in', () => {
      const { toNearby, leaving } = setup();
      leaving.start();
      leaving.leftWhileClosed('place_cafe');
      expect(toNearby).toHaveBeenCalledTimes(1); // and I tap the same Place again at once
      jest.advanceTimersByTime(MIN);
      setVisibility('hidden');
      jest.advanceTimersByTime(31 * MIN);
      setVisibility('visible');
      expect(toNearby.mock.calls.map(([notice]) => notice)).toEqual(['placeLeftAway Café', 'placeLeftIdle Café']);
    });

    it('tells the node the Place only when I entered it while I was there', () => {
      const room = { roomId: 'nearby-v3' } as any;
      const there = setup();
      expect(there.leaving.forNode(() => room)).toEqual({});
      there.leaving.start();
      expect(there.leaving.forNode(() => room)).toEqual({ place: { id: 'place_cafe', latitude: 32.7, longitude: -117.1, awayMs: 5 * MIN, nearbyRoom: room, here: { latitude: 32.71, longitude: -117.12, accuracy: 9 } } });
      there.state.scope = null;
      expect(there.leaving.forNode(() => room)).toEqual({});
      const visitor = setup(false);
      visitor.leaving.start();
      expect(visitor.leaving.forNode(() => room)).toEqual({});
    });
  });

  it('returns to Nearby when the app comes back after a long time in the background', () => {
    const leave = jest.fn();
    const { stop } = installPlaceAutoLeave({
      currentPlaceId: () => 'place_cafe',
      atPlace: () => false,
      leave,
      limits: { awayMs: 5 * MIN, idleMs: 30 * MIN, checkMs: 30_000 },
    });
    setVisibility('hidden');
    jest.setSystemTime(31 * MIN);
    expect(leave).not.toHaveBeenCalled();
    setVisibility('visible');
    expect(leave).toHaveBeenCalledWith('place_cafe', 'idle');
    stop();
  });
});
