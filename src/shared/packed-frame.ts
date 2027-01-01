/**
 * A message between two apps, packed (FEAT-15). A Talk of 2 KB took 15 KB on the line: what the link encrypts is
 * mostly text that packs well, and encrypted bytes written as text take a third more. So the content is packed before
 * the link encrypts it, and the encrypted bytes go as bytes. Only to an app whose signed greeting says it can read
 * that (`packed-frames`); all others get text, as before.
 */

type Zlib = {
  gzipSync(data: Uint8Array): Uint8Array;
  gunzipSync(data: Uint8Array, options: { maxOutputLength: number }): Uint8Array;
};

/** The largest graph message is 256 KB. A few bytes can unpack to a thousand times as much. */
const MAX_UNPACKED_BYTES = 4 * 1024 * 1024;
/** Text begins with `{`. */
const PACKED_FRAME = 1;

/** In Node this is done at once; a page has only the streams. */
const zlib = (): Zlib | undefined =>
  (globalThis as { process?: { getBuiltinModule?: (name: string) => unknown } }).process?.getBuiltinModule?.('zlib') as Zlib | undefined;

export const canReadPackedFrames = (): boolean =>
  !!zlib() || (typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined');

/** A small message must not overtake a large one that was sent, or came, before it. */
function inTurn(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work);
    last = mine.catch(() => undefined);
    return mine;
  };
}
const packing = inTurn();
const unpacking = inTurn();

async function through(bytes: Uint8Array, change: CompressionStream | DecompressionStream, limit = Number.POSITIVE_INFINITY): Promise<Uint8Array> {
  const reader = new Blob([Uint8Array.from(bytes)]).stream().pipeThrough(change).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > limit) {
      void reader.cancel().catch(() => undefined);
      throw new Error('message too large unpacked');
    }
    parts.push(part.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export async function packText(text: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return zlib()?.gzipSync(bytes) ?? packing(() => through(bytes, new CompressionStream('gzip')));
}

export const isPackedText = (bytes: Uint8Array): boolean => bytes[0] === 0x1f && bytes[1] === 0x8b;

export async function unpackText(bytes: Uint8Array): Promise<string> {
  const text = zlib()?.gunzipSync(bytes, { maxOutputLength: MAX_UNPACKED_BYTES })
    ?? await unpacking(() => through(bytes, new DecompressionStream('gzip'), MAX_UNPACKED_BYTES));
  return new TextDecoder().decode(text);
}

/** `1`, the length of the head in two bytes, the head as JSON, then the encrypted bytes. */
export function packedFrame(head: object, encrypted: Uint8Array): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(head));
  const out = new Uint8Array(3 + json.length + encrypted.length);
  out.set([PACKED_FRAME, json.length >> 8, json.length & 0xff]);
  out.set(json, 3);
  out.set(encrypted, 3 + json.length);
  return out.buffer;
}

export function readPackedFrame(data: ArrayBuffer | Uint8Array): { head: Record<string, unknown>; encrypted: Uint8Array } {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const body = 3 + ((bytes[1] ?? 0) << 8) + (bytes[2] ?? 0);
  if (bytes[0] !== PACKED_FRAME || bytes.length <= body) throw new Error('not a packed frame');
  return { head: JSON.parse(new TextDecoder().decode(bytes.subarray(3, body))), encrypted: bytes.subarray(body) };
}
