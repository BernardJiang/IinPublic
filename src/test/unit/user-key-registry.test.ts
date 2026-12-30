import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Gun from 'gun';
import { UserKeyRegistry } from '../../server/services/user-key-registry';
import { installUserKeyGuard, withoutForeignWords } from '../../server/services/user-key-guard';
import { ForeignUserKeysError } from '../../server/services/own-word-book';
import { UserService } from '../../server/services/user-service';
import { TECHSUPPORT_PUB, TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { userIdForKeys } from '../../shared/user-key-id';

const BOB = '11111111-2222-4333-8444-555555555555';
const bob = { pub: 'bob.pub', epub: 'bob.epub' };
const other = { pub: 'other.pub', epub: 'other.epub' };

describe('the hub holds on to the keys of a user ID', () => {
  let dir = '';
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-user-keys-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('an older ID keeps its first keys, also after a restart', () => {
    const first = new UserKeyRegistry({ dir });
    expect(first.accepts(BOB, bob)).toBe(true);
    for (const registry of [first, new UserKeyRegistry({ dir })]) {
      expect(registry.of(BOB)).toEqual(bob);
      expect(registry.accepts(BOB, bob)).toBe(true);
      expect(registry.accepts(BOB, {})).toBe(true); // a record without keys, for example a new name
      expect(registry.accepts(BOB, { epub: bob.epub })).toBe(true);
      for (const given of [other, { ...bob, epub: other.epub }, { ...bob, pub: other.pub }, { epub: other.epub }, { pub: other.pub }, { pub: bob.pub, epub: 7 }, { pub: '', epub: '' }]) {
        expect(registry.accepts(BOB, given)).toBe(false);
      }
    }
  });

  it('remembers whose app signs its looks into the mailbox, and tells once of refused keys', () => {
    const onRefused = jest.fn();
    const registry = new UserKeyRegistry({ dir, onRefused });
    registry.nowSigns(BOB); // no keys known: nothing to hold on to
    expect(registry.mustSign(BOB)).toBe(false);
    registry.accepts(BOB, bob);
    registry.nowSigns(BOB);
    registry.nowSigns(BOB);
    expect(new UserKeyRegistry({ dir }).mustSign(BOB)).toBe(true);
    expect(registry.mustSign(userIdForKeys(bob))).toBe(true);
    registry.accepts(BOB, other);
    registry.accepts(BOB, other, 'graph');
    expect(onRefused.mock.calls).toEqual([[BOB]]);
  });

  it('TechSupport\'s mailbox too, though its keys are not in the list', () => {
    const registry = new UserKeyRegistry({ dir, checkTechSupport: true });
    expect(registry.accepts(TECHSUPPORT_ROOT_USER_ID, { pub: TECHSUPPORT_PUB, epub: 'e' })).toBe(true);
    expect(registry.mustSign(TECHSUPPORT_ROOT_USER_ID)).toBe(false);
    registry.nowSigns(TECHSUPPORT_ROOT_USER_ID);
    expect(new UserKeyRegistry({ dir, checkTechSupport: true }).mustSign(TECHSUPPORT_ROOT_USER_ID)).toBe(true);
  });

  it('a list cut short by a power loss still loads, and goes on', () => {
    new UserKeyRegistry({ dir }).accepts(BOB, bob);
    fs.appendFileSync(path.join(dir, 'user-keys.jsonl'), '\n{"id":"half","pub":"x');
    new UserKeyRegistry({ dir }).accepts('next', other);
    const again = new UserKeyRegistry({ dir });
    expect([again.of(BOB), again.of('next'), again.of('half')]).toEqual([bob, other, undefined]);
  });

  it('an ID made from its keys needs no memory: only those keys, on a phone\'s node too', () => {
    const id = userIdForKeys(bob);
    for (const registry of [new UserKeyRegistry({ dir }), new UserKeyRegistry({ remember: false })]) {
      expect(registry.accepts(id, other)).toBe(false);
      expect(registry.accepts(id, { epub: bob.epub })).toBe(false); // half a pair proves nothing
      expect(registry.accepts(id, bob)).toBe(true);
      expect(registry.of(id)).toBeUndefined();
    }
  });

  it('a phone\'s node does not decide who was first; a full list takes nobody new and still protects the known', () => {
    const node = new UserKeyRegistry({ remember: false });
    expect([node.accepts(BOB, bob), node.accepts(BOB, other)]).toEqual([true, true]);
    const small = new UserKeyRegistry({ dir: null, maxUsers: 1 });
    expect([small.accepts(BOB, bob), small.accepts('next', other), small.of('next'), small.accepts(BOB, other)]).toEqual([true, true, undefined, false]);
  });

  it('TechSupport is only who has its known key', () => {
    const live = new UserKeyRegistry({ dir: null, checkTechSupport: true });
    expect(live.accepts(TECHSUPPORT_ROOT_USER_ID, other)).toBe(false);
    expect(live.accepts(TECHSUPPORT_ROOT_USER_ID, { pub: TECHSUPPORT_PUB, epub: 'e' })).toBe(true);
  });
});

describe('who may publish a user\'s record', () => {
  const service = () => {
    const stored = new Map<string, any>();
    const gun = {
      getOptional: async (key: string) => stored.get(key) ?? null, get: async (key: string) => stored.get(key) ?? null,
      getPath: async () => null, put: async (key: string, value: unknown) => { stored.set(key, value); }, putFast: (key: string, value: unknown) => { stored.set(key, value); },
      getGun: () => ({ get: () => ({ get: () => ({ put: () => undefined }) }) }),
    };
    return { users: new UserService(gun as never, new UserKeyRegistry({ dir: null })), stored };
  };

  it('a second pair of keys is refused, and everybody still gets the first', async () => {
    const { users, stored } = service();
    await users.upsertPublicUser({ id: BOB, stageName: 'Bob Testperson', ...bob });
    await expect(users.upsertPublicUser({ id: BOB, stageName: 'Bob Testperson', ...other })).rejects.toBeInstanceOf(ForeignUserKeysError);
    expect(await users.getUser(BOB)).toMatchObject(bob);
    // Neither a record without keys nor a graph that says otherwise takes them away.
    await users.upsertPublicUser({ id: BOB, stageName: 'Bob Newname' });
    stored.set(`users/${BOB}`, { id: BOB, stageName: 'Bob Newname', ...other });
    expect(await users.getUser(BOB)).toMatchObject({ stageName: 'Bob Newname', ...bob });
  });
});

describe('records that arrive through the shared graph', () => {
  const node = (soul: string, fields: Record<string, unknown>) => ({
    _: { '#': soul, '>': Object.fromEntries(Object.keys(fields).map((key) => [key, 1])) }, ...fields,
  });

  it('lose keys that are not the ID\'s, and nothing else', () => {
    const registry = new UserKeyRegistry({ dir: null });
    registry.accepts(BOB, bob);
    const soul = `users/${BOB}`;
    const same = { '#': 'm', put: { [soul]: node(soul, { stageName: 'Bob', ...bob }) } };
    expect(withoutForeignWords(same, registry)).toBe(same);
    const mixed = withoutForeignWords({ '#': 'm', '##': 1, _: { raw: 'text', via: 'peer' }, put: { [soul]: node(soul, { stageName: 'Bob', ...other }), 'talks/1': { a: 1 } } }, registry);
    expect(mixed.put).toEqual({ [soul]: node(soul, { stageName: 'Bob' }), 'talks/1': { a: 1 } });
    expect([mixed['##'], mixed._.raw, mixed._.via]).toEqual([undefined, undefined, 'peer']);
    expect(withoutForeignWords({ '#': 'm', put: { [soul]: node(soul, { epub: other.epub }) } }, registry)).toBeNull();
    const reads = { '#': 'm', get: { '#': soul } };
    expect(withoutForeignWords(reads, registry)).toBe(reads);
  });

  it('are checked in front of a real Gun graph', async () => {
    const registry = new UserKeyRegistry({ dir: null });
    installUserKeyGuard(Gun, registry);
    const gun: any = (Gun as any)({ peers: [], axe: false, multicast: false, radisk: false, localStorage: false, stats: false, web: undefined });
    const mesh = gun._.opt.mesh;
    expect(mesh.userKeyGuard).toBe(true);
    const soul = `users/${BOB}`;
    const hear = (fields: Record<string, unknown>, state: number, id: string) => mesh.hear.one({
      '#': id, put: { [soul]: { _: { '#': soul, '>': Object.fromEntries(Object.keys(fields).map((key) => [key, state])) }, ...fields } },
    }, { id: 'peer', wire: { send: () => undefined } });
    const read = () => new Promise<any>((resolve) => gun.get(soul).once((value: unknown) => resolve(value), { wait: 50 }));
    const now = Date.now();
    // Nobody becomes the first over the graph, where anybody can write.
    hear({ stageName: 'Bob', ...other }, now - 30, 'm0');
    expect(await read()).toEqual(expect.not.objectContaining({ pub: expect.anything() }));
    registry.accepts(BOB, bob);
    hear({ stageName: 'Bob', ...bob }, now - 20, 'm1');
    expect(await read()).toMatchObject({ stageName: 'Bob', ...bob });
    hear({ stageName: 'Bobby', ...other }, now - 10, 'm2');
    expect(await read()).toMatchObject({ stageName: 'Bobby', ...bob });
  });
});
