import { areasWithoutPeople, VisitedAreas } from '../../web/services/visited-areas';
import { snapPublicLocation } from '../../shared/public-location';

const SD = snapPublicLocation({ latitude: 32.72, longitude: -117.16 }, 10_000);
const LA = snapPublicLocation({ latitude: 34.05, longitude: -118.24 }, 10_000);
const someone = (userId: string, near = SD) => ({ ...near, precisionMeters: 1_000 as const, userId, traveler: false });

describe('city marks on the map', () => {
  it('asks the hub at most every five minutes', async () => {
    let now = 1_000;
    const load = jest.fn(async () => [SD]);
    const visited = new VisitedAreas(load, () => now);
    expect(await visited.get()).toEqual([SD]);
    now += 4 * 60_000;
    await visited.get();
    expect(load).toHaveBeenCalledTimes(1);
    now += 2 * 60_000;
    await visited.get();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps the marks it has when the hub does not answer, and asks again soon', async () => {
    let now = 1_000;
    const load = jest.fn(async () => [SD]);
    const visited = new VisitedAreas(load, () => now);
    await visited.get();
    load.mockRejectedValueOnce(new Error('404'));
    now += 6 * 60_000;
    expect(await visited.get()).toEqual([SD]);
    now += 31_000;
    await visited.get();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('drops the mark of a city where someone else is online, not for me alone', () => {
    expect(areasWithoutPeople([SD, LA], [someone('me'), someone('eve', LA)], 'me')).toEqual([SD]);
  });
});
