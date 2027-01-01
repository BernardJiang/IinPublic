import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import zlib from 'zlib';
import { staticFiles } from '../../server/bootstrap/http-bootstrap';
import { packedStaticFiles } from '../../server/middleware/packed-static-files';

const PROGRAM = Array.from({ length: 3_000 }, (_, i) => `function part${i}(){return "part ${i}";}`).join('\n');

describe('the website\'s programs go packed', () => {
  let parent = '';
  let root = '';
  let app: express.Express;

  beforeEach(() => {
    parent = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-packed-'));
    root = path.join(parent, 'web');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'bundle.js'), PROGRAM);
    fs.writeFileSync(path.join(root, 'small.js'), 'let a = 1;');
    fs.writeFileSync(path.join(root, 'picture.png'), Buffer.alloc(5_000, 7));
    fs.writeFileSync(path.join(root, '.private.js'), PROGRAM);
    fs.writeFileSync(path.join(parent, 'outside.js'), PROGRAM);
    app = express();
    app.use(packedStaticFiles(root), staticFiles(root));
  });
  afterEach(() => { jest.restoreAllMocks(); fs.rmSync(parent, { recursive: true, force: true }); });

  const get = (file: string, accepts: string) => request(app).get(file).set('Accept-Encoding', accepts).buffer(true)
    .parse((res, done) => { const parts: Buffer[] = []; res.on('data', (part: Buffer) => parts.push(part)); res.on('end', () => done(null, Buffer.concat(parts))); });

  it('a current browser gets brotli, an older one gzip, one that reads neither the file as it is', async () => {
    const packed = await get('/bundle.js', 'gzip, deflate, br, zstd').expect(200);
    expect(packed.headers).toMatchObject({ 'content-encoding': 'br', vary: 'Accept-Encoding', 'cache-control': 'public, max-age=0' });
    expect(packed.headers['content-type']).toMatch(/javascript/);
    expect(packed.text ?? '').toBe('');

    for (const [accepts, encoding] of [['gzip, deflate', 'gzip'], ['br;q=0, gzip', 'gzip'], ['identity', undefined]] as const) {
      const other = await get('/bundle.js', accepts).expect(200);
      expect(other.headers['content-encoding']).toBe(encoding);
      expect(other.headers.vary).toBe('Accept-Encoding');
    }
  });

  it('what arrives is the file, and far less goes over the line', async () => {
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as import('net').AddressInfo;
    const raw = (accepts: string) => new Promise<Buffer>((resolve, reject) => {
      import('http').then((http) => http.get({ port, path: '/bundle.js', headers: { 'accept-encoding': accepts } }, (res) => {
        const parts: Buffer[] = []; res.on('data', (part: Buffer) => parts.push(part)); res.on('end', () => resolve(Buffer.concat(parts)));
      }).on('error', reject), reject);
    });
    try {
      const br = await raw('br');
      const gz = await raw('gzip');
      expect(zlib.brotliDecompressSync(br).toString()).toBe(PROGRAM);
      expect(zlib.gunzipSync(gz).toString()).toBe(PROGRAM);
      expect(Math.max(br.length, gz.length)).toBeLessThan(PROGRAM.length / 4);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('packs a file once for many visitors, and again after an update', async () => {
    const reads = jest.spyOn(fs.promises, 'readFile');
    await Promise.all(Array.from({ length: 20 }, () => get('/bundle.js', 'br').expect(200)));
    expect(reads).toHaveBeenCalledTimes(1);

    const { etag } = (await get('/bundle.js', 'br')).headers;
    await request(app).get('/bundle.js').set('Accept-Encoding', 'br').set('If-None-Match', String(etag)).expect(304);
    fs.writeFileSync(path.join(root, 'bundle.js'), `${PROGRAM}\n// new version`);
    const updated = await request(app).get('/bundle.js').set('Accept-Encoding', 'br').set('If-None-Match', String(etag)).expect(200);
    expect(updated.headers.etag).not.toBe(etag);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('leaves everything else to the plain mount, and gives nothing from outside', async () => {
    for (const file of ['/small.js', '/picture.png']) expect((await get(file, 'br').expect(200)).headers['content-encoding']).toBeUndefined();
    await request(app).get('/bundle.js').set('Accept-Encoding', 'br').set('Range', 'bytes=0-9').expect(206);
    for (const file of ['/.private.js', '/..%2foutside.js', '/%2e%2e/outside.js', '/missing.js', '/%E0%A4%A.js']) {
      const { status } = await get(file, 'br');
      expect({ file, refused: [400, 403, 404].includes(status) }).toEqual({ file, refused: true });
    }
  });
});
