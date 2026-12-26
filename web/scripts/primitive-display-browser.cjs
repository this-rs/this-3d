// The seven SceneV2 primitives as a real browser draws them through WebGL,
// by Three and by the optics shader, measured as silhouettes at one
// centimetre per pixel and compared with the contract fixture shared with the
// Rust tracer (crates/optics/tests/fixtures/primitive-contract.json).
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

const unit = v => v.map(x => x / Math.hypot(...v));
const turn = ([x, y, z, w], v) => {
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const c = cross([x, y, z], v), d = cross([x, y, z], c.map((value, axis) => value + w * v[axis]));
  return v.map((value, axis) => value + 2 * d[axis]);
};
const encode = v => 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
// Unit normal of the side of a shape facing +Z above the point (x, y), written
// from the contract, or null at less than a pixel from its outline.
const facing = {
  capsule: ({radius: r, halfHeight: h}) => (x, y) => {
    const up = Math.sign(y) * Math.max(0, Math.abs(y) - h), z = r * r - x * x - up * up;
    return Math.hypot(x, up) > r - .01 ? null : [x / r, up / r, Math.sqrt(z) / r];
  },
  arrow: ({length: l, radius: r}) => (x, y) => {
    const neck = .17 * l, wide = 2.6 * r, slope = wide / (l / 2 - neck);
    if (Math.abs(y - neck) < .01 || Math.abs(y) > l / 2 - .01) return null;
    const edge = y < neck ? r : slope * (l / 2 - y);
    return Math.abs(x) > edge - .01 ? null : unit([x / edge, y < neck ? 0 : slope, Math.sqrt(1 - (x / edge) ** 2)]);
  },
};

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

    // What is mounted has a document of its own: whoever wrote it goes on writing in it, and the view stays what it was.
    const held = await page.evaluate(() => window.heldDocument());
    assert.deepEqual(errors, []);
    assert.ok(held.before === 0 && held.after > 5000, 'a document that was written in after it was mounted: ' + JSON.stringify(held));

    // The optics shader draws the same shapes from its own analytic solids.
    const traced = await page.evaluate(input => window.primitiveDisplay(input, 'optics'), cases.map(({name, primitive}) => ({name, primitive})));
    assert.deepEqual(errors, []);
    let tracedWorst = 0;
    for (const [i, row] of traced.rows.entries()) {
      const {half} = cases[i], turned = [half[2], half[0], half[1]];
      assert.ok(near(row.straight.half, half), `${row.name} by the shader: drawn ${row.straight.half}, contract ${half}`);
      assert.ok(near(row.turned.half, turned), `${row.name} turned by the shader: drawn ${row.turned.half}, contract ${turned}`);
      for (const axis of [0, 1, 2]) tracedWorst = Math.max(tracedWorst, Math.abs(row.straight.half[axis] - half[axis]), Math.abs(row.turned.half[axis] - turned[axis]));
    }
    // And its normals are those of the contract, under its law of matter: a
    // white matte shape under one directional light. Shape, camera and light
    // turned together leave the picture as it was.
    const {matter} = await import('../examples/render-contract/law.mjs');
    const toward = unit([.5, .6, .8]), shaded = {pixels: 0, worstByte: 0};
    for (const {name, primitive} of cases.filter(c => ['capsule', 'arrow'].includes(c.name)))
      for (const quaternion of [[0, 0, 0, 1], unit([.31, -.52, .24, .76])]) {
        const bytes = await page.evaluate(input => window.opticsShading(input), {primitive, quaternion,
          position: turn(quaternion, [0, 0, 10]), up: turn(quaternion, [0, 1, 0]), direction: turn(quaternion, toward).map(v => -v)});
        assert.deepEqual(errors, []);
        const normal = facing[primitive.kind](primitive);
        let count = 0;
        for (const [i, byte] of bytes.entries()) {
          const n = normal((i % 300 + .5 - 150) * .01, (149.5 - Math.floor(i / 300)) * .01);
          if (!n) continue;
          count++;
          const cosine = Math.max(0, n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2]);
          const expected = encode(cosine * Math.PI * matter({roughness: 1}, n, [0, 0, 1]).towards(toward)[0]);
          shaded.worstByte = Math.max(shaded.worstByte, Math.abs(byte - expected));
        }
        assert.ok(count > 1500, `${name}: ${count} pixels compared`);
        shaded.pixels += count;
        assert.ok(shaded.worstByte <= 1.5, `${name} by the shader: ${shaded.worstByte} bytes from the law on the contract's surface`);
      }
    console.log(JSON.stringify({browser: browser.version(), webgl: report.version, renderer: report.renderer,
      cases: report.rows.length, orientations: 2, worstCentimetres: +(worst * 100).toFixed(2), toleranceCentimetres: TOLERANCE * 100,
      heldDocument: held, opticsShader: {worstCentimetres: +(tracedWorst * 100).toFixed(2), shadedPixels: shaded.pixels, worstByte: +shaded.worstByte.toFixed(2)}}));
    console.log('Primitives of a scene, by Three and by the shader of the tracer: OK');
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
