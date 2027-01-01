import type { Request, Response } from 'express';
import zlib from 'zlib';

/** Below this it is one or two packets either way. */
const MIN_CHARS = 4_096;

/**
 * A long list as JSON, packed for whoever can read that: browsers do it by themselves, and so does the
 * `fetch` of a phone's node. 400 people nearby are 312 KB of cards, and a third of that packed.
 */
export function sendPackedJson(req: Request, res: Response, body: unknown): void {
  const text = JSON.stringify(body);
  res.vary('Accept-Encoding').type('json');
  if (text.length < MIN_CHARS || !req.acceptsEncodings('gzip')) { res.send(text); return; }
  zlib.gzip(text, { level: 4 }, (error, packed) => {
    if (res.headersSent || res.destroyed) return;
    if (error) { res.send(text); return; }
    res.set({ 'Content-Encoding': 'gzip', 'Content-Length': String(packed.length) });
    res.end(packed);
  });
}
