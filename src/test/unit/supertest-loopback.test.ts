import http from 'http';
import request from 'supertest';

/**
 * test:all runs Jest beside browsers and e2e servers that hold 127.0.0.1 ports. A supertest app on
 * the IPv6 wildcard must still be the one answering when another process holds 127.0.0.1 on the
 * same port (user-routes got that process's 404, release attempt 9, 2026-12-17). setup.ts
 * connects to such a server over ::1.
 */
describe('supertest reaches its own app', () => {
  it('even when another listener holds 127.0.0.1 on the same port', async () => {
    const other = http.createServer((_req, res) => { res.statusCode = 404; res.end('other process'); });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const port = (other.address() as { port: number }).port;
    const app = http.createServer((_req, res) => res.end('test app'));
    try {
      const bound = await new Promise<boolean>((resolve) => {
        app.once('error', () => resolve(false));
        app.listen(port, () => resolve(true));
      });
      if (!bound) return; // this host does not let the two share a port: nothing to steal it
      const response = await request(app).get('/');
      expect(response.status).toBe(200);
      expect(response.text).toBe('test app');
    } finally {
      app.close();
      other.close();
    }
  });
});
