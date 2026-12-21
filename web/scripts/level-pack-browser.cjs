// A level pack cooked offline in Node, then loaded and drawn by a real
// browser from its text alone: an asset imported from centimetres and Z up,
// and two assets that share one embedded texture. Every request the page
// makes is checked: it fetches code, never an asset.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {createHash} = require('node:crypto');
const {crc32, deflateSync} = require('node:zlib');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');
const fixture = '/test/fixtures/level-pack.html';
const allowed = path => path === fixture || path === '/authoring/level-pack-reader.js' ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
// One centimetre per pixel. The orthographic frustum is given around the camera, which stands half a metre up.
const WIDTH = 600, HEIGHT = 300, PIXELS_PER_METRE = 100, LEFT = -3, EYE = .5, TOP = EYE + 2;
const TEXTURE = [200, 80, 40], PLATE = [0, 255, 0];

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const asset = (id, bytes) => ({id, bytes, sha256: sha256(bytes), license: 'CC0-1.0', provenance: 'Original synthetic browser fixture'});
function solidPng(side, [r, g, b]) {
  const row = 1 + side * 3, raw = Buffer.alloc(side * row);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) raw.set([r, g, b], y * row + 1 + 3 * x);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0); header.writeUInt32BE(side, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function glb(json, binary) {
  const raw = Buffer.from(JSON.stringify(json)), length = (raw.length + 3) & ~3, out = Buffer.alloc(28 + length + binary.length);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(length, 12); out.writeUInt32LE(0x4e4f534a, 16); out.fill(32, 20, 20 + length); raw.copy(out, 20);
  out.writeUInt32LE(binary.length, 20 + length); out.writeUInt32LE(0x004e4942, 24 + length); binary.copy(out, 28 + length);
  return new Uint8Array(out);
}
// A square plate drawn in centimetres with Z up: 100 cm wide, standing 100 cm tall, glowing green.
function plateInCentimetres() {
  const positions = Buffer.from(new Float32Array([-50, 0, 0, 50, 0, 0, 50, 0, 100, -50, 0, 100]).buffer);
  const indices = Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer);
  return glb({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    meshes: [{primitives: [{attributes: {POSITION: 0}, indices: 1, material: 0}]}], materials: [{emissiveFactor: [0, 1, 0]}],
    accessors: [{bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-50, 0, 0], max: [50, 0, 100]},
      {bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR'}],
    bufferViews: [{buffer: 0, byteLength: 48}, {buffer: 0, byteOffset: 48, byteLength: 12}], buffers: [{byteLength: 60}]},
  Buffer.concat([positions, indices]));
}
/** Bounding box, in pixels, of the pixels within `tolerance` of `colour`, and how many there are. */
function region(pixels, colour, tolerance = 6) {
  let x0 = WIDTH, x1 = -1, y0 = HEIGHT, y1 = -1, count = 0;
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const at = 3 * (y * WIDTH + x);
    if (Math.abs(pixels[at] - colour[0]) > tolerance || Math.abs(pixels[at + 1] - colour[1]) > tolerance || Math.abs(pixels[at + 2] - colour[2]) > tolerance) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); count++;
  }
  return {x0, x1, y0, y1, count};
}
/** Pixel rectangle of a metre rectangle [x0, x1] × [y0, y1] in the orthographic view. */
const rectangle = (x0, x1, y0, y1) => ({x0: (x0 - LEFT) * PIXELS_PER_METRE, x1: (x1 - LEFT) * PIXELS_PER_METRE - 1,
  y0: (TOP - y1) * PIXELS_PER_METRE, y1: (TOP - y0) * PIXELS_PER_METRE - 1});
function covers(found, expected, what) {
  for (const key of ['x0', 'x1', 'y0', 'y1']) assert.ok(Math.abs(found[key] - expected[key]) <= 1, `${what}: ${key} ${found[key]} against ${expected[key]}`);
  const area = (expected.x1 - expected.x0 + 1) * (expected.y1 - expected.y0 + 1);
  assert.ok(found.count >= area * .97, `${what}: ${found.count} of ${area} pixels`);
}

async function main() {
  const {importGlb} = await import('../authoring/glb-import.js');
  const {createAssetCatalog} = await import('../src/asset-catalog.js');
  const {cookLevelPack, loadPackedLevel, SHARED_TEXTURE_LEVEL_PACK_FORMAT: format} = await import('../authoring/level-pack.js');
  const {texturedQuad} = await import('../support/shared-texture-fixture.mjs');
  // Offline: import, admit, cook.
  const source = plateInCentimetres(), imported = importGlb(source, {unit: 'cm', up: 'z'});
  const png = solidPng(16, TEXTURE);
  const catalog = await createAssetCatalog([asset('plate', imported.bytes), asset('plate-raw', source),
    texturedQuad('tile-a', {width: 1, pngs: [png, png]}), texturedQuad('tile-b', {width: 2, pngs: [png, png]})]);
  const view = {kind: 'orthographic', position: [0, EYE, 10], target: [0, EYE, 0], left: LEFT, right: 3, bottom: -1, top: 2, far: 50};
  const level = (id, plate) => ({id, document: {format: 'this.world/1', scene: {version: '2', camera: view, lights: [{kind: 'ambient'}],
    nodes: [{id: 'plate', asset: plate}, {id: 'left', asset: 'tile-a', position: [-2.5, 0, 0]}, {id: 'right', asset: 'tile-b', position: [.8, 0, 0]}]}}});
  const text = await cookLevelPack([level('gallery', 'plate'), level('unconverted', 'plate-raw')], {assetCatalog: catalog, format});
  const offline = await loadPackedLevel(text, 'gallery', {format});

  const requests = [];
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; img-src blob: data:; connect-src blob: data:; worker-src blob:; base-uri 'none'"}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
      args: ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
    const origin = 'http://127.0.0.1:' + server.address().port;
    const page = await browser.newPage({serviceWorkers: 'block'}), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      requests.push(url.protocol === 'blob:' || url.protocol === 'data:' ? url.protocol : url.pathname);
      return url.protocol === 'blob:' || url.protocol === 'data:' || (url.origin === origin && allowed(url.pathname)) ? route.continue() : route.abort();
    });
    await page.goto(origin + fixture);
    await page.waitForFunction(() => document.getElementById('result').textContent === 'ready', null, {timeout: 15000})
      .catch(error => { throw new Error('fixture did not start: ' + JSON.stringify(errors), {cause: error}); });
    const show = id => page.evaluate(args => window.levelPack.show(...args), [text, id, format, WIDTH, HEIGHT]);

    // 1. The pack is read by the browser as Node reads it.
    const shown = await show('gallery');
    assert.equal(shown.lost, false);
    assert.equal(shown.fingerprint, offline.fingerprint, 'the level digest is checked in the browser and is the one Node finds');
    assert.deepEqual(shown.assets, ['plate', 'tile-a', 'tile-b'], 'only the closure of this level is decoded');
    assert.deepEqual(shown.textures, offline.textures);
    assert.equal(shown.textures.length, 1);
    assert.deepEqual(shown.textures[0].assets, ['tile-a', 'tile-b'], 'one texture record serves both tiles');

    // 2. The plate drawn in centimetres with Z up stands one metre wide and one metre tall, on the ground.
    covers(region(shown.pixels, PLATE), rectangle(-.5, .5, 0, 1), 'imported plate');
    // 3. Both tiles show the shared texture, each at its own size and place.
    const tiles = region(shown.pixels, TEXTURE);
    assert.equal(tiles.count, region(shown.pixels.slice(), TEXTURE).count);
    const left = region(shown.pixels.map((value, index) => (index / 3 | 0) % WIDTH < 300 ? value : 0), TEXTURE);
    const right = region(shown.pixels.map((value, index) => (index / 3 | 0) % WIDTH >= 300 ? value : 0), TEXTURE);
    covers(left, rectangle(-2.5, -1.5, 0, 1), 'left tile');
    covers(right, rectangle(.8, 2.8, 0, 1), 'right tile');

    // 4. Control: the same file without the import is read as metres, Y up, and is not that plate.
    const raw = await show('unconverted'), stray = region(raw.pixels, PLATE);
    assert.ok(stray.count === 0 || stray.y1 - stray.y0 < 5, 'the unconverted plate lies edge-on, a hundred metres wide: ' + JSON.stringify(stray));
    covers(region(raw.pixels.map((value, index) => (index / 3 | 0) % WIDTH < 300 ? value : 0), TEXTURE), rectangle(-2.5, -1.5, 0, 1), 'left tile, other level');

    // 5. A pack that was touched is refused by the browser, before anything is drawn.
    const refusal = bad => page.evaluate(args => window.levelPack.refusal(...args), [bad, 'gallery', format]);
    assert.equal(await refusal(text), null);
    const flip = text.replace(/"base64":"([A-Za-z0-9+/])/, (all, first) => '"base64":"' + (first === 'A' ? 'B' : 'A'));
    assert.notEqual(flip, text);
    // Moving a node keeps the text canonical and every asset intact: only the level digest can object.
    const moved = text.replace('[-2.5,0,0]', '[-2.4,0,0]');
    assert.notEqual(moved, text);
    for (const [bad, why] of [[flip, 'one base64 character changed'], [text + ' ', 'a trailing space'], [text.replace('"gallery"', '"gallerz"'), 'a level renamed'], [moved, 'a moved node']]) {
      const message = await refusal(bad);
      assert.ok(message && message.length > 0, why + ' is refused');
    }
    assert.match(await page.evaluate(args => window.levelPack.refusal(...args), [text, 'gallery', 'this.level-pack/1']), /^level pack: /, 'read as another format: refused');
    assert.match(await page.evaluate(args => window.levelPack.refusal(...args), [text, 'cellar', format]), /unknown level ID/);

    // 6. The page fetched code only: nothing by URL, and what it decoded came from the text it was handed.
    assert.ok(requests.every(path => path === 'blob:' || path === 'data:' || allowed(path)), 'unexpected request: ' + requests.filter(path => path !== 'blob:' && path !== 'data:' && !allowed(path)));
    assert.ok(requests.filter(path => path.startsWith('/')).every(path => path.endsWith('.js') || path === fixture));
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({browser: browser.version(), packBytes: Buffer.byteLength(text), textures: shown.textures,
      plate: region(shown.pixels, PLATE), left, right, requests: requests.length}));
    console.log('Level pack browser check: OK');
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
