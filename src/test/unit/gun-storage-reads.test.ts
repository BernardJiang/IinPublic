/** @jest-environment node */

// When a record read from Gun's storage is whole (src/core/gun-storage-reads.ts). A stand-in for
// Gun's root lets the test hold Gun's merge back, as a busy phone does: 2026-12-22, two slow phones
// reported a gap in a history that was complete on disk.

import { storageReads } from '../../core/gun-storage-reads';

/* eslint-disable @typescript-eslint/no-explicit-any */

function fakeRoot() {
  const handlers: Record<string, any[]> = { get: [], in: [] };
  const root: any = {
    opt: { store: {} }, graph: {}, next: {},
    on(tag: string, value: any) {
      if (typeof value === 'function') { handlers[tag]!.push(value); return; }
      const run = (i: number, msg: any): void => { handlers[tag]![i]?.call({ to: { next: (m: any) => run(i + 1, m) } }, msg); };
      run(0, value);
    },
  };
  let id = 0;
  return {
    gun: { _: root },
    ask: (soul: string) => { root.on('get', { '#': `ask${(id += 1)}`, get: { '#': soul } }); return `ask${id}`; },
    answer(ask: string, soul: string, fields: Record<string, unknown>, options: { more?: boolean; states?: Record<string, number> } = {}) {
      (root.next[soul] ??= {}).rad = 1; // gun/lib/store.js marks it read before Gun has merged it
      root.on('in', { '@': ask, put: { [soul]: { ...fields, _: { '#': soul, '>': options.states ?? {} } } }, '%': options.more ? 1 : undefined, _: { rad: { '#': soul } } });
    },
    merge(soul: string, fields: Record<string, unknown>) { root.graph[soul] = { ...root.graph[soul], ...fields }; (root.next[soul] ??= {}).put = root.graph[soul]; },
  };
}

const EVENT = { seq: 23, sig: 's', when: 1 };

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

it('reports a storage answer only after the last part, separately from the merge', () => {
  const root = fakeRoot();
  const reads = storageReads(root.gun);
  reads.begin('list');
  const ask = root.ask('list');
  root.answer(ask, 'list', { seq: 23 }, { more: true });
  expect(reads.answered('list')).toBe(false);
  root.answer(ask, 'list', { sig: 's' });
  expect(reads.answered('list')).toBe(true);
  expect(reads.whole('list', { seq: 23 })).toBe(false);
  expect(reads.whole('list', { seq: 23, sig: 's' })).toBe(true);
  reads.end('list');
});

it('a read after one that gave up before Gun merged the answer still waits for the merge', () => {
  const root = fakeRoot();
  const reads = storageReads(root.gun);
  reads.begin('ev/1');
  root.answer(root.ask('ev/1'), 'ev/1', EVENT);
  expect(reads.whole('ev/1', undefined)).toBe(false);
  reads.end('ev/1'); // gave up
  jest.advanceTimersByTime(5_000);

  reads.begin('ev/1');
  root.ask('ev/1');
  expect(reads.whole('ev/1', undefined)).toBe(false);
  root.merge('ev/1', { when: 1 });
  root.ask('ev/1');
  expect(reads.whole('ev/1', { when: 1 })).toBe(false);
  root.merge('ev/1', EVENT);
  expect(reads.whole('ev/1', EVENT)).toBe(true);
  reads.end('ev/1');
});

it('a slow merge is waited for, however often it is looked at', () => {
  const root = fakeRoot();
  const reads = storageReads(root.gun);
  reads.begin('list');
  root.answer(root.ask('list'), 'list', EVENT);
  for (let i = 0; i < 100; i += 1) { jest.advanceTimersByTime(50); expect(reads.whole('list', { when: 1 })).toBe(false); }
});

it('a field from the future is not waited for: Gun holds it back until then', () => {
  const root = fakeRoot();
  const reads = storageReads(root.gun);
  reads.begin('ev/2');
  root.answer(root.ask('ev/2'), 'ev/2', EVENT, { states: { seq: Date.now() + 3_600_000 } });
  expect(reads.whole('ev/2', { sig: 's', when: 1 })).toBe(true);
});

it('a field Gun never takes does not block the record for good', () => {
  const root = fakeRoot();
  const reads = storageReads(root.gun);
  reads.begin('ev/3');
  root.answer(root.ask('ev/3'), 'ev/3', EVENT);
  jest.advanceTimersByTime(60_000);
  let whole = false;
  for (let i = 0; i < 100 && !whole; i += 1) whole = reads.whole('ev/3', { when: 1 });
  expect(whole).toBe(true);
});
