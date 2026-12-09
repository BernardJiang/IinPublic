/** @jest-environment node */

// The embedded node's Radisk settings: flush every second, and files kept to 256 KB so a flush
// rewrites less (four phones, starter tags, 1.0.336). Both can be overridden within bounds.
import { radiskChunkBytes, radiskFlushMs } from '../../server/bootstrap/http-bootstrap';

describe('embedded node radisk settings', () => {
  it('keeps files to 256 KB unless a sane override is given', () => {
    expect(radiskChunkBytes({})).toBe(256 * 1024);
    expect(radiskChunkBytes({ IINPUBLIC_RADISK_CHUNK_BYTES: String(1024 * 1024) })).toBe(1024 * 1024);
    expect(radiskChunkBytes({ IINPUBLIC_RADISK_CHUNK_BYTES: '100' })).toBe(256 * 1024);
    expect(radiskChunkBytes({ IINPUBLIC_RADISK_CHUNK_BYTES: 'lots' })).toBe(256 * 1024);
  });

  it('flushes every second unless a sane override is given', () => {
    expect(radiskFlushMs({})).toBe(1_000);
    expect(radiskFlushMs({ IINPUBLIC_RADISK_FLUSH_MS: '250' })).toBe(250);
    expect(radiskFlushMs({ IINPUBLIC_RADISK_FLUSH_MS: '10' })).toBe(1_000);
  });
});
