const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

// Only this run's loopback origin serves the fixture. The normal Safari app loads the same web
// bundle and Gun worker as usual, with an extra script to drive the test and report fingerprints.
function safariTestRoutes(webRoot, fixture, scenario) {
  const app = express();
  app.disable('x-powered-by');
  const endpoint = `/__ios-test/${scenario.run}/${scenario.phase}`;
  app.get('/', (req, res, next) => {
    if (req.query.iosSimulatorRun !== scenario.run || req.query.phase !== scenario.phase) return next();
    const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
    res.set('Cache-Control', 'no-store').type('html').send(html.replace('</body>', `<script src="${endpoint}.js" defer></script></body>`));
  });
  app.get(`${endpoint}.js`, (_req, res) => {
    res.set('Cache-Control', 'no-store').type('js').send(`
      (async () => {
        const runExchange = ${fixture}
        const result = await runExchange(${JSON.stringify(scenario)}).catch((error) => ({ error: error.message }));
        await fetch(${JSON.stringify(endpoint)}, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result),
        });
      })();
    `);
  });
  app.post(endpoint, express.json({ limit: '32kb' }), (req, res) => {
    console.log('[ios-safari] ' + JSON.stringify(req.body));
    res.sendStatus(204);
  });
  return app;
}

function serveOffline({ port, webRoot, publicRoot, gunRoot, fixture, scenario }) {
  const app = express();
  app.use(safariTestRoutes(webRoot, fixture, scenario));
  app.use(express.static(webRoot));
  app.use('/node_modules/gun', express.static(gunRoot));
  app.use(express.static(publicRoot));
  app.listen(port, '127.0.0.1', () => console.log('[ios-static] ' + JSON.stringify({ port })));
}

module.exports = { safariTestRoutes, serveOffline };
