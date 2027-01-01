import express from 'express';
import request from 'supertest';
import { sendPackedJson } from '../../server/middleware/packed-json';

describe('a long answer goes packed to who can read that', () => {
  const people = { cards: Array.from({ length: 200 }, (_, i) => ({ userId: `user-${i}`, scope: 'nearby', stageName: `Visitor ${i} 你好` })) };
  const app = express();
  app.get('/long', (req, res) => sendPackedJson(req, res, people));
  app.get('/short', (req, res) => sendPackedJson(req, res, { cards: [] }));

  it('packed and plain say the same', async () => {
    const packed = await request(app).get('/long').set('Accept-Encoding', 'gzip, deflate').expect(200);
    const plain = await request(app).get('/long').set('Accept-Encoding', 'identity').expect(200);
    expect(packed.headers['content-encoding']).toBe('gzip');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(Number(packed.headers['content-length'])).toBeLessThan(Number(plain.headers['content-length']) / 3);
    for (const answer of [packed, plain]) {
      expect(answer.headers['content-type']).toMatch(/application\/json/);
      expect(answer.headers.vary).toBe('Accept-Encoding');
      expect(answer.body).toEqual(people);
    }
  });

  it('a phone\'s node reads it with its own fetch, without asking for it', async () => {
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const { port } = server.address() as import('net').AddressInfo;
      const answer = await fetch(`http://127.0.0.1:${port}/long`);
      expect(answer.headers.get('content-encoding')).toBe('gzip');
      expect(await answer.json()).toEqual(people);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('a short answer stays as it is', async () => {
    const short = await request(app).get('/short').set('Accept-Encoding', 'gzip').expect(200);
    expect(short.headers['content-encoding']).toBeUndefined();
    expect(short.body).toEqual({ cards: [] });
  });
});
