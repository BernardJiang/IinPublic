import SEA from 'gun/sea';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Gun from 'gun';
import { ownWordTime, readOwnWord, signOwnWord, type OwnWordPair } from '../../shared/own-word';
import { userIdForKeys } from '../../shared/user-key-id';
import { GunService } from '../../server/services/gun-service';
import { ForeignUserKeysError, OlderOwnWordError, UnsignedOwnWordError } from '../../server/services/own-word-book';
import { installUserKeyGuard, withoutForeignWords } from '../../server/services/user-key-guard';
import { UserKeyRegistry } from '../../server/services/user-key-registry';
import { UserService } from '../../server/services/user-service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const OLDER_ID = '11111111-2222-4333-8444-555555555555';
let bob: OwnWordPair;
let stranger: OwnWordPair;
let BOB = '';
beforeAll(async () => {
  bob = await (SEA as any).pair();
  stranger = await (SEA as any).pair();
  BOB = userIdForKeys(bob);
});

const record = (stageName: string, more: object = {}) => ({ id: 'whatever it says', stageName, languages: ['fr'], profile: [], interests: [], ...more });

describe('a word somebody says about themselves', () => {
  it('reads as it was signed, and names the keys', async () => {
    const word = await signOwnWord('record', BOB, record('Bob'), bob, 1_000);
    expect(ownWordTime(word)).toBe(1_000);
    expect(await readOwnWord('record', BOB, word)).toEqual({ content: record('Bob'), keys: { pub: bob.pub, epub: bob.epub }, at: 1_000 });
  });

  it('is nothing when anything about it is changed', async () => {
    const word = await signOwnWord('record', BOB, record('Bob'), bob);
    const parsed = JSON.parse(word);
    const changed = [
      { ...parsed, content: parsed.content.replace('Bob', 'Bot') },
      { ...parsed, epub: stranger.epub },
      { ...parsed, proof: { ...parsed.proof, pub: stranger.pub } },
      { ...parsed, proof: { ...parsed.proof, timestamp: new Date(Date.now() + 60_000).toISOString() } },
    ].map((each) => JSON.stringify(each));
    for (const each of [...changed, '', '{}', 'null', undefined, 7, `${word}x`]) expect(await readOwnWord('record', BOB, each)).toBeNull();
    // Nor for another person or purpose.
    expect(await readOwnWord('record', OLDER_ID, word)).toBeNull();
    expect(await readOwnWord('block', BOB, word)).toBeNull();
  });
});

const gunOf = (options: object = {}): any => (Gun as any)({ peers: [], axe: false, multicast: false, radisk: false, localStorage: false, stats: false, web: undefined, ...options });

describe('whose word the server takes', () => {
  let dir = '';
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-own-word-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = () => new UserService(new GunService(gunOf()), new UserKeyRegistry({ dir }));
  const nameOf = async (users: UserService, id: string) => (await users.getUser(id, { viewerId: null })).stageName;

  it('a record only from the person it is about, whole, the newest', async () => {
    const users = server();
    const row = { id: 'q', question: 'Tea?', answer: 'Yes', isAuto: false, answeredAt: '2026-12-30T10:00:00.000Z' };
    const rows = [{ ...row, visibility: 'public' }, { ...row, id: 'p', visibility: 'private' }];
    const first = await signOwnWord('record', BOB, record('Bob', { profile: rows, headshot: 'b.png' }), bob, 1_000);
    await users.takeSignedRecord(BOB, first);
    expect(await users.getUser(BOB, { viewerId: null })).toMatchObject({
      id: BOB, pub: bob.pub, epub: bob.epub, stageName: 'Bob', headshot: 'b.png', languages: ['fr'], profile: [{ id: 'q' }],
    });

    await expect(users.takeSignedRecord(BOB, await signOwnWord('record', BOB, record('Evil'), stranger, 9_000))).rejects.toBeInstanceOf(ForeignUserKeysError);
    await expect(users.takeSignedRecord(BOB, 'Evil')).rejects.toBeInstanceOf(UnsignedOwnWordError);
    await expect(users.upsertPublicUser({ id: BOB, stageName: 'Evil', pub: bob.pub, epub: bob.epub })).rejects.toBeInstanceOf(UnsignedOwnWordError);
    expect(() => users.assertUnsignedAllowed(BOB)).toThrow(UnsignedOwnWordError);
    expect(await nameOf(users, BOB)).toBe('Bob');

    await users.takeSignedRecord(BOB, await signOwnWord('record', BOB, record('Robert'), bob, 2_000));
    const older = await users.takeSignedRecord(BOB, first).catch((error) => error);
    expect(older).toBeInstanceOf(OlderOwnWordError);
    expect(older.newest).toBe(2_000);
    const now = await users.getUser(BOB, { viewerId: null });
    expect([now.stageName, now.headshot, now.profile]).toEqual(['Robert', undefined, []]); // picture and answers are gone too
  });

  it('an app from before goes on without a signature, until it signs for the first time, also after a restart', async () => {
    const users = server();
    await users.upsertPublicUser({ id: OLDER_ID, stageName: 'Bob', pub: bob.pub, epub: bob.epub });
    await users.upsertPublicUser({ id: OLDER_ID, stageName: 'Bob the second' });
    expect(await nameOf(users, OLDER_ID)).toBe('Bob the second');
    await users.takeSignedRecord(OLDER_ID, await signOwnWord('record', OLDER_ID, record('Bob signed'), bob));
    for (const each of [users, server()]) {
      await expect(each.upsertPublicUser({ id: OLDER_ID, stageName: 'Evil' })).rejects.toBeInstanceOf(UnsignedOwnWordError);
      await expect(each.blockUser(OLDER_ID, 'carol')).rejects.toBeInstanceOf(UnsignedOwnWordError);
    }
    expect(await nameOf(users, OLDER_ID)).toBe('Bob signed');
  });

  it('a block only from who blocks, about that person, and the newest', async () => {
    const users = server();
    const word = (blocked: boolean, at: number, about = 'carol', pair = bob) => signOwnWord('block', BOB, { about, blocked }, pair, at);
    const blocked = async () => (await users.getBlockStatus(BOB, 'carol')).blocked;
    await expect(users.blockUser(BOB, 'carol')).rejects.toBeInstanceOf(UnsignedOwnWordError);
    await expect(users.blockUser(BOB, 'carol', await word(true, 1_000, 'carol', stranger))).rejects.toBeInstanceOf(ForeignUserKeysError);
    await expect(users.blockUser(BOB, 'carol', await word(true, 1_000, 'dave'))).rejects.toBeInstanceOf(UnsignedOwnWordError);
    await expect(users.blockUser(BOB, 'carol', await word(false, 1_000))).rejects.toBeInstanceOf(UnsignedOwnWordError);
    expect(await blocked()).toBe(false);
    const block = await word(true, 2_000);
    expect(await users.blockUser(BOB, 'carol', block)).toEqual({ changed: true });
    expect(await users.blockUser(BOB, 'carol', block)).toEqual({ changed: false });
    await expect(users.unblockUser(BOB, 'carol')).rejects.toBeInstanceOf(UnsignedOwnWordError);
    expect(await blocked()).toBe(true);
    expect(await users.unblockUser(BOB, 'carol', await word(false, 3_000))).toEqual({ changed: true });
    // The first word, once more, from whoever kept it.
    expect(await users.blockUser(BOB, 'carol', block)).toEqual({ changed: false });
    expect(await blocked()).toBe(false);
  });
});

it('a record with parts gets into a graph that has nothing yet', async () => {
  const gun = gunOf();
  new GunService(gun).putFast('users/a', { stageName: 'Bob', languages: ['fr'], reputation: { blockCount: 0 }, tags: {}, createdAt: new Date(0) });
  const read = (soul: string) => new Promise<any>((resolve) => gun.get(soul).once((value: unknown) => resolve(value), { wait: 50 }));
  expect(await read('users/a')).toMatchObject({ stageName: 'Bob', createdAt: '1970-01-01T00:00:00.000Z', reputation: { '#': 'users/a/reputation' } });
  expect(await read('users/a/languages')).toMatchObject({ 0: 'fr', length: 1 });
  expect(await new Promise((resolve) => gun.get('users/a').get('reputation').get('blockCount').once(resolve))).toBe(0);
});

describe('what the shared graph may say about a person', () => {
  const node = (soul: string, fields: Record<string, unknown>, state = 1) => ({
    _: { '#': soul, '>': Object.fromEntries(Object.keys(fields).map((key) => [key, state])) }, ...fields,
  });

  it('about one whose app signs nothing but the signed record, and the server\'s own numbers never', () => {
    const registry = new UserKeyRegistry({ dir: null });
    const taken: unknown[] = [];
    const left = (soul: string, fields: Record<string, unknown>) =>
      withoutForeignWords({ '#': 'm', put: { [soul]: node(soul, fields), 'talks/1': { a: 1 } } }, registry, (...word) => taken.push(word)).put[soul];
    for (const soul of [`users/${BOB}`, `users/${BOB}/reputation`, `users/${BOB}/location`, `user-public-profile/${BOB}`, `user-tags/${BOB}`, `user-talk-filters/${BOB}`]) {
      expect(left(soul, { stageName: 'Evil' })).toBeUndefined();
      expect(left(soul.replace(BOB, OLDER_ID), { stageName: 'Bob' })).toBeDefined();
    }
    for (const soul of ['block-pairs', 'block-pairs/x', `reputation-friend-marks/${OLDER_ID}/x`, `reputation-person-marks/${OLDER_ID}/x`, `user-age-verification/${OLDER_ID}`]) {
      expect(left(soul, { verified: true })).toBeUndefined();
    }
    expect(taken).toEqual([]);
    expect(left(`users/${BOB}`, { stageName: 'Bob', signed: 'word' })).toBeUndefined();
    expect(left(`users/${OLDER_ID}`, { stageName: 'Bob', signed: 'word' })).toBeDefined();
    expect(taken).toEqual([[BOB, 'word'], [OLDER_ID, 'word']]);
  });

  it('a server that lost everything gets the record back from anybody who has it, and only as it was signed', async () => {
    let users: UserService | undefined;
    const registry = new UserKeyRegistry({ dir: null });
    installUserKeyGuard(Gun, registry, (id, signed) => { void users?.hearSignedRecord(id, signed).catch(() => undefined); });
    const gun = gunOf();
    users = new UserService(new GunService(gun), registry);
    const soul = `users/${BOB}`;
    let count = 0;
    const hear = (fields: Record<string, unknown>) => gun._.opt.mesh.hear.one(
      { '#': `m${count += 1}`, put: { [soul]: node(soul, fields, Date.now()) } }, { id: 'peer', wire: { send: () => undefined } },
    );
    const name = async () => (await users!.getUser(BOB, { viewerId: null }).catch(() => null))?.stageName;
    hear({ id: BOB, stageName: 'Evil', pub: bob.pub, epub: bob.epub });
    hear({ stageName: 'Evil', signed: await signOwnWord('record', BOB, record('Evil'), stranger) });
    expect(await name()).toBeUndefined();
    hear({ stageName: 'Evil', signed: await signOwnWord('record', BOB, record('Bob'), bob) });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await name()).toBe('Bob');
    hear({ stageName: 'Evil' });
    expect(await name()).toBe('Bob');
    // Others read the shared graph itself, and can check the record there.
    const inGraph: any = await new Promise((resolve) => gun.get(soul).once((value: unknown) => resolve(value), { wait: 50 }));
    expect(inGraph.stageName).toBe('Bob');
    expect(inGraph.reputation).toEqual({ '#': `${soul}/reputation` });
    expect((await readOwnWord<any>('record', BOB, inGraph.signed))?.content.stageName).toBe('Bob');
    expect(await users.getUser(BOB, { viewerId: null })).not.toHaveProperty('signed');
  }, 20_000);
});
