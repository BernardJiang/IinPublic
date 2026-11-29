/** @jest-environment jsdom */

import { parseNativeBackgroundEvents, readNativeBackgroundEvents } from '../../web/services/native-background-events';

const validEvent = {
  version: 1,
  id: 'fresh',
  kind: 'incoming-talk',
  createdAt: '2026-01-02T03:04:05.000Z',
  envelopeId: 'envelope-1',
  payload: {
    roomId: 'room-1',
    broadcastAt: '2026-01-02T03:04:05.000Z',
    talkId: 'talk-1',
    authorId: 'author-1',
    authorName: 'Pat',
    title: 'Need a ride',
    questionCount: 1,
    talkData: { id: 'talk-1', questions: [] },
  },
} as const;

describe('native background event bridge', () => {
  it('returns control before native loopback I/O completes and ignores another request', async () => {
    let requestId = '';
    const bridge = { requestEvents: jest.fn((id: string) => { requestId = id; return true; }) };
    const pending = readNativeBackgroundEvents(bridge);
    expect(bridge.requestEvents).toHaveBeenCalledTimes(1);
    let settled = false;
    void pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);

    window.dispatchEvent(new CustomEvent('iinpublic-background-agent-events', {
      detail: { id: 'stale', payload: '{"events":[{"id":"wrong"}]}' },
    }));
    expect(settled).toBe(false);
    window.dispatchEvent(new CustomEvent('iinpublic-background-agent-events', {
      detail: { id: requestId, payload: JSON.stringify({ events: [validEvent] }) },
    }));
    await expect(pending).resolves.toEqual([validEvent]);
  });

  it('settles without a blocking compatibility call when the async native bridge is unavailable', async () => {
    await expect(readNativeBackgroundEvents({})).resolves.toEqual([]);
    await expect(readNativeBackgroundEvents({ requestEvents: () => false })).resolves.toEqual([]);
  });

  it('drops malformed native journal entries before application handlers see them', () => {
    expect(parseNativeBackgroundEvents([
      validEvent,
      { ...validEvent, id: '' },
      { ...validEvent, payload: { ...validEvent.payload, talkData: null } },
      { ...validEvent, kind: 'unexpected' },
    ])).toEqual([validEvent]);
    expect(parseNativeBackgroundEvents({ events: [validEvent] })).toEqual([]);
  });
});
