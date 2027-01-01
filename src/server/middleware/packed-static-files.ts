/**
 * The website's own programs, packed (brotli or gzip) for a browser that can read that: `bundle.js` is 2.6 MB of
 * text and 0.57 MB packed. Each file is packed once, at its first request, and kept in memory until it changes on
 * disk. Anything else (pictures, small files, parts of files, old browsers) goes on to the plain mount behind it.
 * Not for a phone's node: its page is on the same phone.
 */
import type { RequestHandler } from 'express';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import zlib from 'zlib';

type Encoding = 'br' | 'gzip';

const PACKED_TYPES = /\.(?:js|css|html|svg|json|map|txt)$/;
/** Below this the headers weigh as much as what packing saves. */
const MIN_BYTES = 2_048;
/** 2% more than the best, in a thirtieth of the time. */
const BROTLI_QUALITY = 9;

const brotli = promisify<Buffer, zlib.BrotliOptions, Buffer>(zlib.brotliCompress);
const gzip = promisify<Buffer, zlib.ZlibOptions, Buffer>(zlib.gzip);

const pack = (bytes: Buffer, encoding: Encoding): Promise<Buffer> => (encoding === 'br'
  ? brotli(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })
  : gzip(bytes, { level: 9 }));

/** The file a request names, or null if that is not plainly one inside the folder. */
function fileOf(folder: string, requestPath: string): string | null {
  let name: string;
  try { name = decodeURIComponent(requestPath); } catch { return null; }
  if (name.includes('\0') || name.split(/[\\/]/).some((part) => part.startsWith('.'))) return null;
  const file = path.join(folder, name);
  return file.startsWith(folder + path.sep) ? file : null;
}

export function packedStaticFiles(root: string): RequestHandler {
  const folder = path.resolve(root);
  const kept = new Map<string, { version: string; packed: Promise<Buffer> }>();

  const packedFile = (file: string, encoding: Encoding, version: string): Promise<Buffer> => {
    const key = `${encoding} ${file}`;
    const known = kept.get(key);
    if (known?.version === version) return known.packed;
    const packed = fs.promises.readFile(file).then((bytes) => pack(bytes, encoding));
    kept.set(key, { version, packed });
    packed.catch(() => { if (kept.get(key)?.packed === packed) kept.delete(key); });
    return packed;
  };

  return (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api/') || !PACKED_TYPES.test(req.path)) return next();
    res.vary('Accept-Encoding');
    const encoding: Encoding | null = req.acceptsEncodings('br') ? 'br' : req.acceptsEncodings('gzip') ? 'gzip' : null;
    const file = fileOf(folder, req.path);
    if (!encoding || !file || req.headers.range) return next();
    void (async () => {
      const stat = await fs.promises.stat(file);
      if (!stat.isFile() || stat.size < MIN_BYTES) return next();
      const version = `${stat.size.toString(16)}-${Math.round(stat.mtimeMs).toString(16)}`;
      const body = await packedFile(file, encoding, version);
      res.type(path.extname(file));
      res.set({
        'Content-Encoding': encoding,
        'Cache-Control': 'public, max-age=0',
        'Last-Modified': stat.mtime.toUTCString(),
        ETag: `W/"${version}-${encoding}"`,
      });
      if (req.fresh) return void res.status(304).end();
      res.set('Content-Length', String(body.length));
      return void res.end(req.method === 'HEAD' ? undefined : body);
    })().catch(() => { if (res.headersSent) res.destroy(); else next(); });
  };
}
