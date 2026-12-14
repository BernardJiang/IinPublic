import { movedEnough, shouldFollowGps } from '../../shared/location-follow';

describe('following my GPS while the app is open', () => {
  it('re-reads GPS only for a visible Resident on a real GPS device whose point is not pinned', () => {
    const base = { resident: true, hasRealGps: true, visible: true, pinned: false };
    expect(shouldFollowGps(base)).toBe(true);
    expect(shouldFollowGps({ ...base, resident: false })).toBe(false);
    expect(shouldFollowGps({ ...base, hasRealGps: false })).toBe(false);
    expect(shouldFollowGps({ ...base, visible: false })).toBe(false);
    expect(shouldFollowGps({ ...base, pinned: true })).toBe(false);
  });

  it('takes a fix 50 m or more away and ignores jitter', () => {
    const here = { latitude: 32.7157, longitude: -117.1611 };
    expect(movedEnough(undefined, here)).toBe(true);
    expect(movedEnough(here, { latitude: 32.7159, longitude: -117.1611 })).toBe(false); // ~22 m
    expect(movedEnough(here, { latitude: 32.7162, longitude: -117.1611 })).toBe(true); // ~56 m
    expect(movedEnough(here, { latitude: 32.8, longitude: -117.1611 })).toBe(true); // a car, 9 km on
  });
});
