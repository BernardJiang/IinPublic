/**
 * Arabic and Hebrew map labels were drawn left to right with unjoined letters: the map never
 * loaded MapLibre's RTL text plugin (closed-test tester report, 2026-12-08). The plugin now
 * ships with the app as `maplibre/mapbox-gl-rtl-text.mjs`, which the MapLibre worker loads
 * with import() (an `.mjs` URL), and the CSP lets it compile its WebAssembly.
 */
import { spawnSync } from 'child_process';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { configureHttpMiddleware } from '../../server/bootstrap/http-bootstrap';

const pluginPath = path.resolve(
  __dirname,
  '../../../node_modules/@mapbox/mapbox-gl-rtl-text/dist/mapbox-gl-rtl-text.js',
);

describe('map RTL text plugin', () => {
  it('registers itself when imported as a module and shapes Arabic right to left', () => {
    // The worker import()s the asset as an ES module, so load it the same way (in a child
    // node, since Jest runs CommonJS) with the worker's `self.registerRTLTextPlugin` hook.
    const probe = `
      let plugin;
      globalThis.self = { registerRTLTextPlugin: (p) => { plugin = p; } };
      globalThis.location = { href: 'http://localhost/' };
      const { pathToFileURL } = await import('node:url');
      // The package is "type": "module", so node loads this .js as an ES module.
      await import(pathToFileURL(process.argv[1]).href);
      for (let i = 0; i < 100 && !plugin; i++) await new Promise((r) => setTimeout(r, 20));
      if (!plugin) throw new Error('plugin did not register');
      console.log(JSON.stringify({
        shaped: [...plugin.applyArabicShaping('مصر')].map((c) => c.codePointAt(0)),
        bidi: plugin.processBidirectionalText('Egypt مصر', []),
      }));
    `;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', probe, pluginPath], {
      encoding: 'utf8',
      timeout: 20_000,
    });
    expect(run.stderr).toBe('');
    const out = JSON.parse(run.stdout.trim()) as { shaped: number[]; bidi: string[] };
    // مصر: meem initial, sad medial, reh final (joined presentation forms).
    expect(out.shaped).toEqual([0xfee3, 0xfebc, 0xfeae]);
    // Drawn left to right on the canvas, the Arabic run comes out reversed.
    expect(out.bidi).toEqual(['Egypt رصم']);
  });

  it('the CSP lets the plugin compile WebAssembly but still blocks JavaScript eval', async () => {
    const app = express();
    configureHttpMiddleware(app);
    const res = await request(app).get('/node_modules/gun/gun.js').expect(200);
    const csp = String(res.headers['content-security-policy']);
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src ')) ?? '';
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc).not.toMatch(/'unsafe-eval'/);
  });
});
