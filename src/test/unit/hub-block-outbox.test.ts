/** @jest-environment node */
/** A block made without a network reaches the hub later, also after a restart of the browser (BUG-15). */
import { HubBlockOutbox, HubRefusal } from '../../web/services/hub-block-outbox';

function setup() {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => { saved.set(key, value); },
    removeItem: (key: string) => { saved.delete(key); },
  };
  const state = { online: true, refuse: false, got: [] as string[], tries: 0 };
  const tell = async (_userId: string, targetId: string, blocked: boolean) => {
    state.tries += 1;
    if (state.refuse) throw new HubRefusal('HTTP 400');
    if (!state.online) throw new TypeError('Failed to fetch');
    state.got.push(`${targetId} ${blocked}`);
  };
  return { saved, state, start: () => new HubBlockOutbox(tell, storage) };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

it('tells the hub at once and keeps nothing', async () => {
  const { saved, state, start } = setup();
  start().say('me', 'them', true);
  await jest.advanceTimersByTimeAsync(0);
  expect(state.got).toEqual(['them true']);
  expect(saved.size).toBe(0);
});

it('goes on trying for hours, and then the hub has the last word only', async () => {
  const { saved, state, start } = setup();
  state.online = false;
  const outbox = start();
  outbox.say('me', 'them', true);
  outbox.say('me', 'other', true);
  outbox.say('me', 'them', false);
  await jest.advanceTimersByTimeAsync(3 * 60 * 60_000);
  expect(state.tries).toBeLessThan(200);
  state.online = true;
  await jest.advanceTimersByTimeAsync(60_000);
  expect(state.got).toEqual(['other true', 'them false']);
  expect(saved.size).toBe(0);
});

it('is still there after a restart', async () => {
  const { state, start } = setup();
  state.online = false;
  start().say('me', 'them', true);
  await jest.advanceTimersByTimeAsync(10);
  jest.clearAllTimers(); // the page is gone
  state.online = true;
  start().resume();
  await jest.advanceTimersByTimeAsync(0);
  expect(state.got).toEqual(['them true']);
});

it('an unblock made while the block is on its way still goes out', async () => {
  const { state, start } = setup();
  const outbox = start();
  outbox.say('me', 'them', true);
  outbox.say('me', 'them', false);
  await jest.advanceTimersByTimeAsync(0);
  expect(state.got).toEqual(['them true', 'them false']);
});

it('what the hub refuses is not asked again', async () => {
  const { saved, state, start } = setup();
  state.refuse = true;
  start().say('me', 'them', true);
  await jest.advanceTimersByTimeAsync(60 * 60_000);
  expect(state.tries).toBe(1);
  expect(saved.size).toBe(0);
});
