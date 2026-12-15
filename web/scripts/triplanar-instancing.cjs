const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');
const fixture = '/test/fixtures/triplanar-instancing.html';
const allowed = path => path === fixture ||
  /^\/(?:src\/[\w.-]+|node_modules\/three\/build\/three\.(?:module|core))\.js$/.test(path);

async function main() {
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {
        'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; base-uri 'none'",
      }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({
      ...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
      args: ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const page = await browser.newPage({serviceWorkers: 'block'});
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin && allowed(url.pathname) ? route.continue() : route.abort();
    });
    await page.goto(origin + fixture);
    await page.waitForFunction(() => document.getElementById('result').textContent !== 'waiting', null, {timeout: 15000});
    const result = await page.locator('#result').textContent();
    assert.ok(!result.startsWith('ERROR'), result);
    const rows = JSON.parse(result);
    assert.equal(rows.length, 12);
    const maxDelta = Math.max(...rows.map(row => Math.abs(row.plain - row.inst)));
    assert.ok(maxDelta <= 1, 'instance / plain difference: ' + JSON.stringify(rows));
    assert.ok(rows.some(row => row.plain > 100), 'the scene must not be all black');
    assert.ok(Math.max(...rows.map(row => row.plain)) - Math.min(...rows.map(row => row.plain)) > 40,
      'rotation must affect lighting');
    console.log(JSON.stringify({version: browser.version(), samples: rows.length, maxDelta}));
  } finally {
    await browser?.close();
    await new Promise(ok => server.close(ok));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
