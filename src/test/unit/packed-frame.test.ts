/** @jest-environment node */
import { gzipSync } from 'zlib';
import { canReadPackedFrames, isPackedText, packedFrame, packText, readPackedFrame, unpackText } from '../../shared/packed-frame';

// FEAT-15: what goes between two apps is packed before the link encrypts it.
describe('a packed message', () => {
  const text = JSON.stringify({ type: 'mesh', frame: { payload: { raw: 'Kaffee um drei? ☕️ 好的 '.repeat(300) } } });
  const inNode = (process as any).getBuiltinModule;
  afterEach(() => { (process as any).getBuiltinModule = inNode; });
  /** A page has no zlib, only the streams. */
  const asInAPage = () => { (process as any).getBuiltinModule = undefined; };

  it('packed on a phone is read in a page, and the other way round', async () => {
    const byNode = await packText(text);
    asInAPage();
    expect(canReadPackedFrames()).toBe(true);
    const byPage = await packText(text);
    expect(await unpackText(byNode)).toBe(text);
    (process as any).getBuiltinModule = inNode;
    expect(await unpackText(byPage)).toBe(text);
    for (const packed of [byNode, byPage]) {
      expect(isPackedText(packed)).toBe(true);
      expect(packed.length).toBeLessThan(text.length / 10);
    }
    expect(isPackedText(new TextEncoder().encode(text))).toBe(false);
  });

  it('a few bytes that would unpack to many megabytes are refused, on a phone and in a page', async () => {
    const bomb = gzipSync(Buffer.alloc(64 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(100_000);
    await expect(unpackText(bomb)).rejects.toThrow();
    asInAPage();
    await expect(unpackText(bomb)).rejects.toThrow('too large');
  });

  it('in a page a small message does not overtake a large one before it, also after one that cannot be read', async () => {
    asInAPage();
    const order: string[] = [];
    const texts = { large: `{"a":"${Array.from({ length: 200_000 }, (_, i) => (i * 7919) % 97).join('')}"}`, small: '{"b":1}' };
    const packed: Record<string, Uint8Array> = {};
    await Promise.all(Object.entries(texts).map(async ([name, text]) => { packed[name] = await packText(text); order.push(`packed ${name}`); }));
    await Promise.all([
      unpackText(packed.large!.slice(0, 500)).catch(() => { order.push('broken'); }),
      ...Object.entries(texts).map(async ([name, text]) => { expect(await unpackText(packed[name]!)).toBe(text); order.push(`read ${name}`); }),
    ]);
    expect(order).toEqual(['packed large', 'packed small', 'broken', 'read large', 'read small']);
  });

  it('keeps its head and its encrypted bytes apart, and refuses anything else', () => {
    const head = { type: 'encrypted-frame', pub: 'p'.repeat(700) };
    const encrypted = Uint8Array.from({ length: 5_000 }, (_, i) => i % 256);
    const wire = packedFrame(head, encrypted);
    expect(wire.byteLength).toBe(3 + JSON.stringify(head).length + encrypted.length);
    for (const data of [wire, Buffer.from(wire)]) {
      const read = readPackedFrame(data);
      expect(read.head).toEqual(head);
      expect(Buffer.from(read.encrypted).equals(Buffer.from(encrypted))).toBe(true);
    }
    for (const bad of [new Uint8Array(0), new Uint8Array([1]), new Uint8Array(wire).slice(0, 300), new TextEncoder().encode('{"type":"x"}')]) {
      expect(() => readPackedFrame(bad)).toThrow();
    }
  });
});
