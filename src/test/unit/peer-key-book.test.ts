import { PeerKeyBook, type PeerKeyEntry } from '../../core/peer-key-book';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { userIdForKeys } from '../../shared/user-key-id';

const BOB = '11111111-2222-4333-8444-555555555555';
const bob = { pub: 'bob.pub', epub: 'bob.epub' };
const other = { pub: 'other.pub', epub: 'other.epub' };

describe('the app\'s memory for other people\'s keys', () => {
  it('an ID made from its keys takes only those, whoever says otherwise and in whatever order', () => {
    const id = userIdForKeys(bob);
    const book = new PeerKeyBook();
    expect(book.learn(id, other, 'record')).toBe(false);
    expect(book.epub(id)).toBeUndefined();
    book.learn(id, { epub: other.epub }, 'hint'); // no signing key next to it: cannot be checked yet
    expect(book.learn(id, bob, 'hint')).toBe(true);
    for (const source of ['hint', 'record'] as const) {
      expect(book.learn(id, other, source)).toBe(false);
      expect(book.learn(id, { epub: other.epub }, source)).toBe(false);
    }
    expect([book.epub(id), book.surePub(id)]).toEqual([bob.epub, bob.pub]);
  });

  it('an older ID: the first record stays, a hint gives way to a record and never replaces one', () => {
    const refused = jest.fn();
    const book = new PeerKeyBook({ onRefused: refused });
    expect(book.learn(BOB, { epub: other.epub }, 'hint')).toBe(true);
    expect([book.epub(BOB), book.surePub(BOB)]).toEqual([other.epub, undefined]);
    expect(book.learn(BOB, bob, 'record')).toBe(true);
    expect(book.learn(BOB, other, 'record')).toBe(false);
    expect(book.learn(BOB, { epub: other.epub }, 'hint')).toBe(false);
    expect(book.learn(BOB, { epub: bob.epub }, 'hint')).toBe(true);
    expect([book.epub(BOB), book.surePub(BOB)]).toEqual([bob.epub, bob.pub]);
    expect(refused.mock.calls).toEqual([[BOB, 'record'], [BOB, 'hint']]);
  });

  it('a contact keeps the keys they were added with', () => {
    const book = new PeerKeyBook({ pinned: (id) => (id === BOB ? bob : undefined) });
    expect(book.epub(BOB)).toBe(bob.epub);
    expect(book.learn(BOB, other, 'record')).toBe(false);
    expect(book.learn(BOB, { pub: other.pub, epub: bob.epub }, 'record')).toBe(false);
    expect(book.checked(BOB, { id: BOB, stageName: 'Bob', ...other })).toEqual({ id: BOB, stageName: 'Bob', ...bob });
    const onlyPub = new PeerKeyBook({ pinned: () => ({ pub: bob.pub }) });
    expect(onlyPub.checked(BOB, { stageName: 'Bob', ...other })).toEqual({ stageName: 'Bob', pub: bob.pub });
  });

  it('a record with somebody else\'s keys is used without them', () => {
    const id = userIdForKeys(bob);
    const book = new PeerKeyBook();
    expect(book.checked(id, { stageName: 'Bob', ...other })).toEqual({ stageName: 'Bob' });
    expect(book.checked(id, { stageName: 'Bob', ...bob })).toEqual({ stageName: 'Bob', ...bob });
    expect(book.checked(id, { stageName: 'Bob', ...other })).toEqual({ stageName: 'Bob', ...bob });
    expect(book.checked('nobody', { stageName: 'New' })).toEqual({ stageName: 'New' });
  });

  it('a hint is compared with the record once before something is encrypted, and used as it is without a network', async () => {
    const book = new PeerKeyBook();
    const read = jest.fn(async (id: string) => book.checked(id, bob));
    expect(await book.confirmed(BOB, read)).toBeUndefined(); // nothing known: the caller looks it up its own way
    book.learn(BOB, { epub: other.epub }, 'hint');
    expect(await book.confirmed(BOB, read)).toBe(bob.epub);
    expect(await book.confirmed(BOB, read)).toBe(bob.epub);
    expect(read).toHaveBeenCalledTimes(1);

    const offline = new PeerKeyBook();
    offline.learn(BOB, { epub: bob.epub }, 'hint');
    expect(await offline.confirmed(BOB, () => new Promise(() => undefined), 5)).toBe(bob.epub);
    const never = jest.fn(() => Promise.reject(new Error('no network')));
    expect(await offline.confirmed(BOB, never, 5)).toBe(bob.epub);
    expect(never).not.toHaveBeenCalled();
  });

  it('TechSupport can be given a new key', () => {
    const book = new PeerKeyBook();
    book.learn(TECHSUPPORT_ROOT_USER_ID, bob, 'record');
    expect(book.learn(TECHSUPPORT_ROOT_USER_ID, other, 'record')).toBe(true);
    expect(book.epub(TECHSUPPORT_ROOT_USER_ID)).toBe(other.epub);
    expect(book.surePub(TECHSUPPORT_ROOT_USER_ID)).toBeUndefined();
  });

  it('is kept over a restart, is bounded, and reads an older app\'s list as hints', () => {
    let saved: Array<[string, PeerKeyEntry]> = [];
    const book = new PeerKeyBook({ max: 2, save: (entries) => { saved = [...entries]; } });
    book.learn('a', bob, 'record');
    book.learn('b', bob, 'record');
    book.learn('a', bob, 'record');
    book.learn('c', other, 'record');
    expect(saved.map(([id]) => id)).toEqual(['a', 'c']);
    const stored = JSON.parse(JSON.stringify(Object.fromEntries(saved)));
    const again = new PeerKeyBook({ initial: PeerKeyBook.parse(stored) });
    expect(again.learn('a', other, 'record')).toBe(false);
    const old = new PeerKeyBook({ initial: PeerKeyBook.parse({ [BOB]: other.epub, broken: 7, '': 'x' }) });
    expect([old.epub(BOB), old.epub('broken')]).toEqual([other.epub, undefined]);
    expect(old.learn(BOB, bob, 'record')).toBe(true);
    expect(PeerKeyBook.parse(null)).toEqual([]);
  });
});
