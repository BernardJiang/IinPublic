import express from 'express';
import request from 'supertest';
import { configureHttpMiddleware } from '../../server/bootstrap/http-bootstrap';

describe('production static-file boundary', () => {
  it('serves required Gun worker assets without exposing repository files', async () => {
    const app = express();
    configureHttpMiddleware(app);

    await request(app).get('/node_modules/gun/gun.js').expect(200);
    await request(app).get('/package.json').expect(404);
    await request(app).get('/src/server/index.ts').expect(404);
    await request(app).get('/.env').expect(404);
  });
});

describe('static mounts skip API paths (OPEN-124)', () => {
  it('serves files but never an /api/ or /gun path, which go to the routes', async () => {
    const fs = await import('fs');
    const os = await import('os');
    const path = await import('path');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-static-'));
    try {
      fs.mkdirSync(path.join(root, 'api'));
      fs.writeFileSync(path.join(root, 'api', 'ping'), 'from disk');
      fs.writeFileSync(path.join(root, 'hello.txt'), 'hello');
      const { staticFiles } = await import('../../server/bootstrap/http-bootstrap');
      const app = express();
      app.use(staticFiles(root));
      app.get('/api/ping', (_req, res) => { res.json({ ok: true }); });
      const api = await request(app).get('/api/ping').expect(200);
      expect(api.body).toEqual({ ok: true });
      await request(app).get('/hello.txt').expect(200, 'hello');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the page Android opens from its package (PackagedPage.kt)', () => {
  it('carries the security headers this server sends', async () => {
    const fs = await import('fs');
    const app = express();
    configureHttpMiddleware(app);
    app.get('/page', (_req, res) => { res.send('page'); });
    const { headers } = await request(app).get('/page').expect(200);
    const packaged = JSON.parse(fs.readFileSync('platforms/mobile/nodejs-project/page-headers.json', 'utf8')) as Record<string, string>;
    const names = Object.keys(headers).filter((name) => /^(content-security|cross-origin|origin-agent|referrer|x-(content|dns|download|frame|permitted|xss))/.test(name));
    expect(packaged).toEqual(Object.fromEntries(names.map((name) => [name, headers[name]])));
  });
});
