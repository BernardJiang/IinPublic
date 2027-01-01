import { forgetHubTimeForTest, hubTime, HUB_TIME_HEADER, learnHubTime } from '../../shared/hub-time';
import { createSignedP2PEnvelopeProof, verifySignedP2PEnvelopeProof } from '../../shared/p2p-runtime';
import { createSignedRoomPresenceRecord, verifySignedRoomPresenceRecord } from '../../shared/p2p-presence';
import { activeRoomScope, BASELINE_ROOM_PROTOCOL_CHECKPOINT } from '../../shared/active-exchange-room';
import { NEARBY_CARD_MAX_FUTURE_MS } from '../../shared/nearby-v3-card';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const SEA = require('gun/sea');
const RIGHT = Date.parse('2027-01-02T12:00:00.000Z');
const answer = (saidAt: number) => ({ headers: new Headers({ [HUB_TIME_HEADER]: String(saidAt) }) });

describe('the time devices agree on (BUG-57)', () => {
  let clock = RIGHT;
  beforeEach(() => {
    clock = RIGHT;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
    forgetHubTimeForTest();
  });
  afterEach(() => { jest.restoreAllMocks(); forgetHubTimeForTest(); });

  it('follows the hub when my clock is off, in both directions, and goes back when it is set right', () => {
    for (const off of [8_000, 180_000, -600_000, 3_600_000]) {
      clock = RIGHT + off;
      learnHubTime(answer(RIGHT), clock);
      expect(hubTime()).toBe(RIGHT);
    }
    clock = RIGHT;
    learnHubTime(answer(RIGHT), clock);
    expect(hubTime()).toBe(RIGHT);
  });

  it('leaves a clock alone that is right within two seconds, and does not waver with slow answers', () => {
    clock = RIGHT + 1_500;
    learnHubTime(answer(RIGHT), clock);
    expect(hubTime()).toBe(clock);

    clock = RIGHT + 60_000;
    learnHubTime(answer(RIGHT), clock);
    const known = hubTime() - clock;
    // The hub wrote its time at the start of a four-second answer, then at the end of one.
    for (const wroteAfter of [0, 4_000]) {
      const askedAt = clock;
      clock += 4_000;
      learnHubTime(answer(askedAt + known + wroteAfter), askedAt);
      expect(hubTime() - clock).toBe(known);
    }
  });

  it('learns nothing from an answer without a time, one that took long, or one from before the clock was changed', () => {
    learnHubTime({ headers: new Headers() }, clock);
    learnHubTime({}, clock);
    const askedAt = clock;
    clock += 15 * 60_000; // A phone that slept in between.
    learnHubTime(answer(askedAt), askedAt);
    clock = askedAt - 60_000; // The clock was set back in between.
    learnHubTime(answer(askedAt), askedAt);
    expect(hubTime()).toBe(clock);
  });

  it('a signature made with a wrong clock counts once the hub\'s time is known, and so does my check of others', async () => {
    const pair = await SEA.pair();
    const payload = { say: 'hello' };
    clock = RIGHT + 10 * 60_000;
    const before = await createSignedP2PEnvelopeProof({ pair, payload });
    learnHubTime(answer(RIGHT), clock);
    const after = await createSignedP2PEnvelopeProof({ pair, payload });
    // At the other device, whose clock is right.
    const theirs = { payload, now: new Date(RIGHT) };
    expect(await verifySignedP2PEnvelopeProof({ proof: before, ...theirs })).toEqual({ ok: false, reason: 'stale timestamp' });
    expect(await verifySignedP2PEnvelopeProof({ proof: after, ...theirs })).toEqual({ ok: true });
    // Here, with my wrong clock, what they signed.
    const fromThem = await createSignedP2PEnvelopeProof({ pair, payload, timestamp: new Date(RIGHT).toISOString() });
    expect(await verifySignedP2PEnvelopeProof({ proof: fromThem, payload })).toEqual({ ok: true });
  });

  it('I am still present in a room I entered before I knew that my clock is ahead', async () => {
    const pair = await SEA.pair();
    clock = RIGHT + 10 * 60_000;
    const enteredAt = new Date(clock).toISOString();
    learnHubTime(answer(RIGHT), clock);
    const roomScope = activeRoomScope({
      ...BASELINE_ROOM_PROTOCOL_CHECKPOINT, version: 1, roomId: 'place_1', enteredAt, transitionId: 't',
    } as unknown as Parameters<typeof activeRoomScope>[0]);
    const record = await createSignedRoomPresenceRecord({ userId: 'me', pair, roomScope, enteredAt });
    expect(record.enteredAt).toBe(new Date(RIGHT).toISOString());
    expect(await verifySignedRoomPresenceRecord(record, new Date(RIGHT))).toMatchObject({ ok: true });
  });

  it('a card for Nearby may be as far ahead as every other signed message', () => {
    expect(NEARBY_CARD_MAX_FUTURE_MS).toBe(120_000);
  });
});
