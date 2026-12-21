// The seven SceneV2 primitives as a real browser draws them through WebGL,
// measured as silhouettes at one centimetre per pixel and compared with the
// contract fixture shared with the Rust tracer
// (crates/optics/tests/fixtures/primitive-contract.json).
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');
const fixture = '/test/fixtures/primitive-display.html';
const allowed = path => path === fixture ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
const cases = JSON.parse(readFileSync(resolve(root, '../crates/optics/tests/fixtures/primitive-contract.json'), 'utf8'));
// A silhouette edge lands within one pixel of the true edge on each side.
const TOLERANCE = .011;
const near = (measured, expected) => measured.every((value, axis) => Math.abs(value - expected[axis]) <= TOLERANCE);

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
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin && allowed(url.pathname) ? route.continue() : route.abort();
    });
    await page.goto(origin + fixture);
    await page.waitForFunction(() => document.getElementById('result').textContent === 'ready', null, {timeout: 15000})
      .catch(error => { throw new Error('fixture did not start: ' + JSON.stringify(errors), {cause: error}); });
    const run = list => page.evaluate(input => window.primitiveDisplay(input), list);
    const report = await run(cases.map(({name, primitive}) => ({name, primitive})));
    assert.deepEqual(errors, []);
    assert.equal(report.lost, false);
    assert.equal(report.rows.length, 14);
    let worst = 0;
    for (const [i, row] of report.rows.entries()) {
      const {half, primitive} = cases[i];
      assert.ok(near(row.straight.half, half), `${row.name}: drawn ${row.straight.half}, contract ${half}`);
      // Turned so that no axis stays in place, the extents follow: X to Y, Y to Z, Z to X.
      const turned = [half[2], half[0], half[1]];
      assert.ok(near(row.turned.half, turned), `${row.name} turned: drawn ${row.turned.half}, contract ${turned}`);
      for (const axis of [0, 1, 2]) worst = Math.max(worst, Math.abs(row.straight.half[axis] - half[axis]), Math.abs(row.turned.half[axis] - turned[axis]));
      // A flat shape seen edge-on draws nothing; every solid is seen from all three sides.
      const flat = primitive.kind === 'plane' || primitive.kind === 'quad';
      assert.equal(Object.values(row.straight.views).filter(count => count > 0).length, flat ? 1 : 3, row.name + ' views');
    }
    // Controlled defects: the measurement tells a height from a half height and a quad from a plane.
    const [short, lying] = (await run([{name: 'cylinder whose half height was taken for its height', primitive: {kind: 'cylinder', radius: .5, height: .8}},
      {name: 'plane given for a quad', primitive: {kind: 'plane', width: 1.6, depth: 2.2}}])).rows;
    assert.equal(near(short.straight.half, cases.find(c => c.name === 'cylinder').half), false, 'a half height taken for a height is seen');
    assert.equal(near(lying.straight.half, cases.find(c => c.name === 'quad').half), false, 'a plane is not a quad');
    console.log(JSON.stringify({browser: browser.version(), webgl: report.version, renderer: report.renderer,
      cases: report.rows.length, orientations: 2, worstCentimetres: +(worst * 100).toFixed(2), toleranceCentimetres: TOLERANCE * 100}));
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
