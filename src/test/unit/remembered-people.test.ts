import { RememberedPeople } from '../../web/services/remembered-people';

const person = (userId: string) => ({ latitude: 32.7, longitude: -117.1, precisionMeters: 1_000 as const, userId, traveler: false, away: true });

describe('remembered people on the map', () => {
  it('asks the hub at most every five minutes and never shows me to myself', async () => {
    let now = 1_000;
    const load = jest.fn(async () => [person('me'), person('eve')]);
    const people = new RememberedPeople(load, () => now);
    expect((await people.get('me')).map((dot) => dot.userId)).toEqual(['eve']);
    now += 4 * 60_000;
    await people.get('me');
    expect(load).toHaveBeenCalledTimes(1);
    now += 2 * 60_000;
    await people.get('me');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps the people it has when the hub does not answer, and asks again soon', async () => {
    let now = 1_000;
    const load = jest.fn(async () => [person('eve')]);
    const people = new RememberedPeople(load, () => now);
    await people.get();
    load.mockRejectedValueOnce(new Error('404'));
    now += 6 * 60_000;
    expect(await people.get()).toHaveLength(1);
    now += 31_000;
    await people.get();
    expect(load).toHaveBeenCalledTimes(3);
  });
});
