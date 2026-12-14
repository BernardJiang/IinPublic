import { PUBLIC_LOCATION_PRECISIONS, receivedPublicPoint, snapPublicLocation } from '../../shared/public-location';
import { appTalkOf } from '../../core/device-graph/sync/graph-host';

// Owner 2026-12-14: the app holds my own precise location, never anyone else's.
describe('receivedPublicPoint: someone else\'s location is never finer than the public grid', () => {
  const exact = { latitude: 32.9183417, longitude: -117.1795562 };

  it('keeps a grid centre an honest sender published (the walk\'s Talk location)', () => {
    expect(receivedPublicPoint({ latitude: 32.918613, longitude: -117.178183 })).toEqual({ latitude: 32.918613, longitude: -117.178183 });
    for (const precision of PUBLIC_LOCATION_PRECISIONS) {
      const centre = snapPublicLocation(exact, precision);
      expect(receivedPublicPoint(centre)).toEqual({ latitude: centre.latitude, longitude: centre.longitude });
    }
  });

  it('snaps an exact GPS point (a modified sender) to the finest public square', () => {
    const snapped = snapPublicLocation(exact, 400);
    expect(receivedPublicPoint(exact)).toEqual({ latitude: snapped.latitude, longitude: snapped.longitude });
    expect(receivedPublicPoint(exact)).not.toEqual(exact);
  });

  it('drops what is not a point', () => {
    expect(receivedPublicPoint(undefined)).toBeUndefined();
    expect(receivedPublicPoint({ latitude: 'x', longitude: 1 })).toBeUndefined();
    expect(receivedPublicPoint({ latitude: 95, longitude: 1 })).toBeUndefined();
  });

  it('applies to every Talk the app is handed (appTalkOf)', () => {
    const talk = appTalkOf({ id: 't', versionId: 'v', createdAt: 1, updatedAt: 1, title: 'x', meta: { authorLocation: exact, originalAuthorLocation: { latitude: 'bad' } } });
    const snapped = snapPublicLocation(exact, 400);
    expect(talk.authorLocation).toEqual({ latitude: snapped.latitude, longitude: snapped.longitude });
    expect(talk).not.toHaveProperty('originalAuthorLocation');
  });
});
