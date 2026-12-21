// The lit reference scene as a real browser draws it through WebGL, mounted by
// the engine's own path, against the image the Rust tracer stores for it:
// silhouette, depth and colour, each with its own threshold. Then a lost and
// restored context, what is left alive after dispose, and each effect kind
// with its fallback. No speed is measured or claimed.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');
const fixture = '/test/fixtures/render-contract.html';
const allowed = path => path === fixture ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
const fixtures = name => JSON.parse(readFileSync(resolve(root, '../crates/optics/tests/fixtures/' + name), 'utf8'));
const scenes = fixtures('lit-reference-scenes.json'), tracer = fixtures('lit-reference-tracer.json');
const {width, height, depthUnit, colourUnit} = tracer;

// Thresholds, declared per measure. Depth is in metres, colour in sRGB bytes.
const DEPTH = {flat: 1e-4, ball: .02};
const COLOUR = {flat: 5, ball: 6};
const SILHOUETTE = 6;      // pixels per frame that may differ, all of them on an edge of the reference
const OTHER_SURFACE = .1;  // a depth this far off is another surface, not an inaccuracy
// A rasteriser may place a vertex a sixteenth of a pixel away from where it is
// (four sub-pixel bits is all the API promises). On a surface seen at a slant
// that moves the sampled point along the depth slope, so depth is allowed
// what an eighth of a pixel of slope can explain, on top of its threshold.
const SUBPIXEL = 1 / 8;

/** Largest depth step to a neighbour of the same node, in metres per pixel. */
function slope(frame, index) {
  const x = index % width, y = (index - x) / width, id = frame.ids[index];
  let steepest = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height || frame.ids[ny * width + nx] !== id) continue;
    steepest = Math.max(steepest, Math.abs(frame.depth[ny * width + nx] - frame.depth[index]) * depthUnit);
  }
  return steepest;
}

function judge(frame, shot, depth, encode) {
  const inside = interior(frame.ids);
  const report = {silhouette: 0, offEdge: 0, depth: 0, colour: 0, judged: 0, worstDepth: {flat: 0, ball: 0}, worstFacing: 0, worstColour: {flat: 0, ball: 0}};
  for (let index = 0; index < width * height; index++) {
    const id = frame.ids[index], metres = frame.depth[index] * depthUnit, kind = id === 3 ? 'ball' : 'flat';
    const covered = depth[index] > 0;
    if (covered !== (id > 0) || (covered && Math.abs(depth[index] - metres) > OTHER_SURFACE)) {
      report.silhouette++;
      if (inside[index]) report.offEdge++;
      continue;
    }
    if (!id || !inside[index]) continue;
    report.judged++;
    const off = Math.abs(depth[index] - metres), steep = slope(frame, index);
    report.worstDepth[kind] = Math.max(report.worstDepth[kind], off);
    // Where the surface faces the camera there is no slope to hide behind.
    if (kind === 'flat' && steep < 1e-5) report.worstFacing = Math.max(report.worstFacing, off);
    if (off > DEPTH[kind] + SUBPIXEL * steep) report.depth++;
    let worst = 0;
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(shot[3 * index + k] - encode(frame.colour[3 * index + k] * colourUnit)));
    report.worstColour[kind] = Math.max(report.worstColour[kind], worst);
    if (worst > COLOUR[kind]) report.colour++;
  }
  return report;
}
let interior, linearToSrgb;

async function main() {
  ({interior: interiorOf, linearToSrgb} = await import('../examples/render-contract/lit.mjs'));
  interior = ids => interiorOf(ids, width, height);
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; img-src blob: data:; base-uri 'none'"}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
      args: ['--no-proxy-server', ...(process.env.CHROME_ARGS ?? '--use-angle=swiftshader --enable-unsafe-swiftshader').split(' ')]});
    const origin = 'http://127.0.0.1:' + server.address().port;
    const page = await browser.newPage({serviceWorkers: 'block'}), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin && allowed(url.pathname) ? route.continue() : route.abort();
    });
    await page.goto(origin + fixture);
    await page.waitForFunction(() => document.getElementById('result').textContent === 'ready', null, {timeout: 15000})
      .catch(error => { throw new Error('fixture did not start: ' + JSON.stringify(errors), {cause: error}); });
    const call = async (method, ...args) => { if (process.env.TRACE) console.error('call', method); return page.evaluate(([name, list]) => window.renderContract[name](...list), [method, args]); };
    const baseline = await call('live');

    // 1. Silhouette, depth and colour of the lit frames, each on its own threshold.
    const rows = [], shots = [];
    let gpu;
    for (const [index, {name, scene}] of scenes.frames.entries()) {
      const shot = await call('mount', scene, width, height), depth = await call('depth', scene, width, height);
      assert.equal(shot.lost, false);
      gpu = shot.renderer;
      const report = judge(tracer.frames[index], shot.pixels, depth, linearToSrgb);
      rows.push({frame: name, ...report});
      shots.push({pixels: shot.pixels, depth});
      assert.ok(report.silhouette <= SILHOUETTE && report.offEdge === 0, `${name} silhouette: ${JSON.stringify(report)}`);
      assert.equal(report.depth, 0, `${name} depth: ${JSON.stringify(report.worstDepth)}`);
      assert.ok(report.worstFacing <= DEPTH.flat, `${name}: a face seen head-on is within ${DEPTH.flat} m`);
      assert.equal(report.colour, 0, `${name} colour: ${JSON.stringify(report.worstColour)}`);
      assert.ok(report.judged > 400, name + ': every node has interior pixels that are judged');
    }
    // The measures are not vacuous, and they are separate.
    const asLinear = judge(tracer.frames[1], shots[1].pixels, shots[1].depth, value => 255 * Math.min(1, Math.max(0, value)));
    assert.ok(asLinear.colour > asLinear.judged * .9 && asLinear.depth === 0 && asLinear.silhouette === rows[1].silhouette,
      'bytes read without the sRGB transfer fail on colour alone: ' + JSON.stringify(asLinear));
    const otherFrame = judge(tracer.frames[0], shots[1].pixels, shots[1].depth, linearToSrgb);
    assert.ok(otherFrame.offEdge > 20, 'the other frame fails on silhouette: ' + JSON.stringify(otherFrame));

    // 2. A lost context, for real, then restored: the same bytes again.
    const before = await call('capture');
    const loss = await call('loseAndRestore');
    assert.deepEqual(loss, {during: true, after: false});
    const after = await call('capture');
    assert.deepEqual(after.pixels, before.pixels, 'the frame after the restored context is the frame before the loss');
    assert.deepEqual(before.pixels, shots[1].pixels, 'and rendering twice gives the same frame');

    // 3. Nothing is left alive after dispose, mount after mount.
    await call('dispose');
    const emptied = await call('live');
    assert.ok(Object.values(baseline).every(count => count === 0), 'nothing exists before the first mount');
    const cycles = [];
    for (let cycle = 0; cycle < 12; cycle++) {
      await call('mount', scenes.frames[cycle % 2].scene, width, height);
      const busy = await call('live');
      await call('dispose');
      cycles.push({busy, idle: await call('live')});
    }
    assert.ok(cycles[0].busy.buffers > 0 && cycles[0].busy.programs > 0 && cycles[0].busy.vertexArrays > 0, 'the count sees the scene: ' + JSON.stringify(cycles[0].busy));
    for (const {idle} of cycles) assert.deepEqual(idle, cycles[0].idle, 'what stays after dispose does not grow');
    // And it is nothing: not a scene's objects, not the renderer's own.
    assert.deepEqual(cycles[0].idle, {buffers: 0, textures: 0, programs: 0, shaders: 0, framebuffers: 0, renderbuffers: 0, vertexArrays: 0});
    assert.deepEqual(emptied, cycles[0].idle, 'the same after a lost context');

    // 4. Each effect kind draws on its own fixture, and its fallback is the scene without it.
    const {base, cases, seconds} = scenes.effects, effects = [];
    const view = async scene => {
      await call('mount', scene, width, height);
      await call('capture', seconds / 3);
      await call('move', 'ball', 1);
      await call('capture', 2 * seconds / 3);
      await call('move', 'ball', 1);
      const shot = await call('capture', seconds);
      await call('dispose');
      return shot.pixels;
    };
    const plain = await view(base);
    assert.deepEqual(await view(base), plain, 'the base scene is the same frame twice');
    const changed = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 3) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 8) n++; return n; };
    // What one scene leaves on the context must not show in the next: a trail ends on blended, depth-less draws.
    await view({...base, effects: [cases.find(item => item.kind === 'trails').effect]});
    assert.deepEqual(await view(base), plain, 'a scene mounted after a scene with a trail is drawn the same');
    for (const {kind, effect} of cases) {
      const on = changed(await view({...base, effects: [effect]}), plain);
      const off = await view({...base, effects: [{...effect, enabled: false}]});
      effects.push({kind, pixels: on});
      assert.ok(on >= 20, `${kind} draws: ${on} pixels changed`);
      assert.deepEqual(off, plain, kind + ' disabled is the scene without it, byte for byte');
      assert.deepEqual(await call('live'), cycles[0].idle, kind + ' leaves nothing alive');
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({browser: browser.version(), renderer: gpu, frames: rows, lostAndRestored: true,
      mounts: cycles.length, alive: {busy: cycles[0].busy, idle: cycles[0].idle}, effects}));
    console.log('Render colour browser check: OK');
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
let interiorOf;
main().catch(error => { console.error(error); process.exitCode = 1; });
