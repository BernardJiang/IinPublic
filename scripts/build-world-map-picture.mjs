/**
 * Draws src/web/assets/world-map.webp: the whole world at map zoom 1 (1024 px), shown while the
 * real map starts (src/web/ui/map-view-cover.ts). Run again only when the map style changes:
 *   node scripts/build-world-map-picture.mjs
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const STYLE = process.env.IINPUBLIC_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty';
const dist = path.resolve('node_modules/maplibre-gl/dist');
const page = `<!doctype html><link rel=stylesheet href=/maplibre-gl.css><body style="margin:0"><div id=m style="width:1024px;height:1024px"></div>
<script type=module>import * as gl from '/maplibre-gl.mjs'; gl.setWorkerUrl('/maplibre-gl-worker.mjs');
const map = new gl.Map({ container: 'm', style: ${JSON.stringify(STYLE)}, center: [0, 0], zoom: 1, attributionControl: false, fadeDuration: 0 });
map.once('idle', () => { window.picture = map.getCanvas().toDataURL('image/webp', 0.6); });</script>`;
const server = createServer((request, response) => {
  if (request.url === '/') { response.setHeader('content-type', 'text/html'); response.end(page); return; }
  try {
    response.setHeader('content-type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript');
    response.end(readFileSync(path.join(dist, path.basename(request.url))));
  } catch { response.statusCode = 404; response.end(); }
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
const browser = await chromium.launch();
try {
  const tab = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await tab.goto(`http://127.0.0.1:${server.address().port}/`);
  const url = await (await tab.waitForFunction(() => window.picture, null, { timeout: 60_000 })).jsonValue();
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync('src/web/assets/world-map.webp', bytes);
  console.log(`world-map.webp ${bytes.length} bytes`);
} finally { await browser.close(); server.close(); }
