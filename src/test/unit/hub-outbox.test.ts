/** @jest-environment node */
/** What the phone's node still has to tell the hub, without a network and across a kill (BUG-15). */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { EmbeddedHubRelayRequestError } from '../../node-app/embedded-hub-relay-client';
import { HubOutbox, blockKey } from '../../node-app/hub-outbox';

const key = blockKey('me', 'them');
let dir = '';
let made: HubOutbox[] = [];

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-hub-outbox-')); });
afterEach(() => {
  made.forEach((outbox) => outbox.stop());
  made = [];
  fs.rmSync(dir, { recursive: true, force: true });
  jest.useRealTimers();
});

function hub() {
  const state = { online: true, got: [] as string[], answer: undefined as undefined | (() => Promise<void>) };
  const call = (name: string) => async (...args: unknown[]) => {
    await state.answer?.();
    if (!state.online) throw new TypeError('fetch failed');
    state.got.push(`${name} ${args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ')}`);
  };
  return { state, client: { setBlock: call('block'), postDelegateRequest: call('request') } };
}
const outboxOn = (client: ReturnType<typeof hub>['client'], where: string | undefined = dir) => {
  const outbox = new HubOutbox(client as never, where);
  made.push(outbox);
  return outbox;
};

it('sends at once when the hub answers, and keeps nothing', async () => {
  const { state, client } = hub();
  const outbox = outboxOn(client);
  await expect(outbox.send(key, 'setBlock', 'me', 'them', true)).resolves.toBe('sent');
  expect(state.got).toEqual(['block me them true']);
  expect(outbox.waiting()).toBe(0);
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('keeps a request without a network and sends it as soon as the hub answers anything', async () => {
  const { state, client } = hub();
  const outbox = outboxOn(client);
  state.online = false;
  await expect(outbox.send(key, 'setBlock', 'me', 'them', true)).resolves.toBe('waiting');
  expect(outbox.isWaiting(key)).toBe(true);
  state.online = true;
  outbox.hubAnswered();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(state.got).toEqual(['block me them true']);
  expect(outbox.isWaiting(key)).toBe(false);
});

it('tries again by itself, less and less often, and never gives up', async () => {
  jest.useFakeTimers();
  const { state, client } = hub();
  let tries = 0;
  state.answer = async () => { tries += 1; };
  state.online = false;
  const outbox = outboxOn(client);
  await outbox.send(key, 'setBlock', 'me', 'them', true);
  await jest.advanceTimersByTimeAsync(60 * 60_000);
  expect(tries).toBeGreaterThan(50);
  expect(tries).toBeLessThan(75);
  state.online = true;
  await jest.advanceTimersByTimeAsync(60_000);
  expect(state.got).toEqual(['block me them true']);
});

it('is still there after the app was killed, in the order it was asked for', async () => {
  const { state, client } = hub();
  state.online = false;
  const before = outboxOn(client);
  await before.send('request/2', 'postDelegateRequest', { id: '2' } as never);
  await before.send(key, 'setBlock', 'me', 'them', true);
  before.stop();
  fs.writeFileSync(path.join(dir, 'half.json.tmp'), '{"key":"x"');
  // Kept by 1.0.509, which had the chat with TechSupport on the server: it is not sent any more.
  fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify({ key: 'support/1', call: 'postSupportMessage', args: ['conv', {}], seq: 1 }));
  state.online = true;
  const after = outboxOn(client);
  expect(after.waiting()).toBe(2);
  after.hubAnswered();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(state.got).toEqual(['request {"id":"2"}', 'block me them true']);
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('sends only the last word about the same person', async () => {
  const { state, client } = hub();
  state.online = false;
  const outbox = outboxOn(client);
  await outbox.send(key, 'setBlock', 'me', 'them', true);
  await outbox.send(key, 'setBlock', 'me', 'them', false);
  state.online = true;
  outbox.hubAnswered();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(state.got).toEqual(['block me them false']);
});

it('an unblock waits for a block that is still on its way', async () => {
  const { state, client } = hub();
  let release: () => void = () => undefined;
  state.answer = () => new Promise<void>((resolve) => { release = resolve; });
  const outbox = outboxOn(client);
  const first = outbox.send(key, 'setBlock', 'me', 'them', true);
  await Promise.resolve();
  const second = outbox.send(key, 'setBlock', 'me', 'them', false);
  await new Promise((resolve) => setTimeout(resolve, 10));
  state.answer = undefined;
  release();
  await Promise.all([first, second]);
  expect(state.got).toEqual(['block me them true', 'block me them false']);
  expect(outbox.waiting()).toBe(0);
});

it('a request the hub refuses is reported and not kept; a busy hub is asked again', async () => {
  const { state, client } = hub();
  const outbox = outboxOn(client);
  state.answer = async () => { throw new EmbeddedHubRelayRequestError(400, '', 'no'); };
  await expect(outbox.send(key, 'setBlock', 'me', 'them', true)).rejects.toThrow('no');
  expect(outbox.waiting()).toBe(0);
  state.answer = async () => { throw new EmbeddedHubRelayRequestError(503, '', 'busy'); };
  await expect(outbox.send(key, 'setBlock', 'me', 'them', true)).resolves.toBe('waiting');
});

it('Erase this device takes them along', async () => {
  const { state, client } = hub();
  state.online = false;
  const outbox = outboxOn(client);
  await outbox.send(key, 'setBlock', 'me', 'them', true);
  outbox.wipe();
  expect(outboxOn(client).waiting()).toBe(0);
  state.online = true;
  await expect(outbox.send(key, 'setBlock', 'me', 'other', true)).resolves.toBe('sent');
});
