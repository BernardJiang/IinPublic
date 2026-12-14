/**
 * @jest-environment jsdom
 *
 * Leaving a Place on its own (owner decision 2026-12-13): walk away for 5 minutes, or come back
 * after 30 minutes in the background; entering stays a tap, and a visitor from afar is never
 * removed for distance.
 */
import { PlaceAutoLeave, installPlaceAutoLeave, placeLeftNotice } from '../../web/app/place-auto-leave';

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
    const stop = installPlaceAutoLeave({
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

  it('returns to Nearby when the app comes back after a long time in the background', () => {
    const leave = jest.fn();
    const stop = installPlaceAutoLeave({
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
