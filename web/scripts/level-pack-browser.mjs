// Level packs cooked offline in Node, then loaded and drawn by the real
// browsers of this machine from their text alone, each at the end of its own
// driver: an asset imported from centimetres and Z up, one from a left-handed
// program, assets that share one embedded picture, a file packed by gltfpack,
// and clips that animate morph weights. What the page draws is compared with
// rectangles worked out here, what it uploads is counted, and every request it
// makes is checked: it fetches code, never an asset.
//
//   node scripts/level-pack-browser.mjs [blink] [gecko] [webkit]
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32, deflateSync} from 'node:zlib';
import {expandGlb} from '../authoring/glb-expand.js';
import {importGlb} from '../authoring/glb-import.js';
import {cookLevelPack, loadPackedLevel, POSITION_MORPH_LEVEL_PACK_FORMAT, SHARED_TEXTURE_LEVEL_PACK_FORMAT as format} from '../authoring/level-pack.js';
import {createAssetCatalog, POSITION_MORPH_PROFILE} from '../src/asset-catalog.js';
import {texturedQuad} from '../support/shared-texture-fixture.mjs';
import {breathGlb, breathing, container, packedBytes} from '../test/fixtures/packed-glb.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/level-pack.html';
const allowed = path => path === fixture || ['level-pack-reader', 'glb-expand', 'glb-file'].some(name => path === `/authoring/${name}.js`) ||
  /^\/(?:src\/[\w.-]+\.js|presentation\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
// One centimetre per pixel. The orthographic frustum is given around the camera, which stands half a metre up.
const WIDTH = 600, HEIGHT = 300, PIXELS_PER_METRE = 100, LEFT = -3, EYE = .5, TOP = EYE + 2;
const view = {kind: 'orthographic', position: [0, EYE, 10], target: [0, EYE, 0], left: LEFT, right: 3, bottom: -1, top: 2, far: 50};
const TEXTURE = [200, 80, 40], PLATE = [0, 255, 0], SIGN = [0, 0, 255];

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
/** Quads that glow in one colour and show one side: each is four corners, the front where the usual cross product points. */
function glowing(quads, colour) {
  const points = quads.flat(), bound = pick => [0, 1, 2].map(k => pick(...points.map(point => point[k])));
  const positions = Buffer.from(Float32Array.from(points.flat()).buffer), indices = Buffer.from(Uint16Array.from(quads.flatMap((_, q) => [0, 1, 2, 0, 2, 3].map(k => 4 * q + k))).buffer);
  return container({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    meshes: [{primitives: [{attributes: {POSITION: 0}, indices: 1, material: 0}]}], materials: [{emissiveFactor: colour}],
    accessors: [{bufferView: 0, componentType: 5126, count: points.length, type: 'VEC3', min: bound(Math.min), max: bound(Math.max)}, {bufferView: 1, componentType: 5123, count: 6 * quads.length, type: 'SCALAR'}],
    bufferViews: [{buffer: 0, byteLength: positions.length}, {buffer: 0, byteOffset: positions.length, byteLength: indices.length}], buffers: [{byteLength: positions.length + indices.length}]}, Buffer.concat([positions, indices]));
}
// A square plate drawn in centimetres with Z up: 100 cm wide, standing 100 cm tall, glowing green.
const plateInCentimetres = () => glowing([[[-50, 0, 0], [50, 0, 0], [50, 0, 100], [-50, 0, 100]]], [0, 1, 0]);
// A sign as Unity or Direct3D hold it: X to the right of who reads it, Y up, Z away from them. A post, and a flag on the right of its top.
const board = (x0, x1, y0, y1) => [[x0, y0, 0], [x0, y1, 0], [x1, y1, 0], [x1, y0, 0]];
const leftHandedSign = () => glowing([board(0, .5, 0, 1), board(.5, 1, .5, 1)], [0, 0, 1]);

/** Bounding box, in pixels, of the pixels within `tolerance` of `colour` from column `from` to column `to`, and how many there are. */
function region(pixels, colour, [from, to] = [0, WIDTH], tolerance = 6) {
  let x0 = WIDTH, x1 = -1, y0 = HEIGHT, y1 = -1, count = 0;
  for (let y = 0; y < HEIGHT; y++) for (let x = from; x < to; x++) {
    const at = 3 * (y * WIDTH + x);
    if (Math.abs(pixels[at] - colour[0]) > tolerance || Math.abs(pixels[at + 1] - colour[1]) > tolerance || Math.abs(pixels[at + 2] - colour[2]) > tolerance) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); count++;
  }
  return {x0, x1, y0, y1, count};
}
/** Pixel rectangle of a metre rectangle [x0, x1] × [y0, y1] in the orthographic view, and the part of it that is covered. */
const rectangle = (x0, x1, y0, y1, part = 1) => ({x0: (x0 - LEFT) * PIXELS_PER_METRE, x1: (x1 - LEFT) * PIXELS_PER_METRE - 1,
  y0: (TOP - y1) * PIXELS_PER_METRE, y1: (TOP - y0) * PIXELS_PER_METRE - 1, part});
function covers(found, expected, what) {
  for (const key of ['x0', 'x1', 'y0', 'y1']) assert.ok(Math.abs(found[key] - expected[key]) <= 1, `${what}: ${key} ${found[key]} against ${expected[key]}`);
  const area = (expected.x1 - expected.x0 + 1) * (expected.y1 - expected.y0 + 1) * expected.part;
  assert.ok(Math.abs(found.count - area) <= area * .03, `${what}: ${found.count} of ${area} pixels`);
}

// Offline: import, expand, admit, cook.
const plate = plateInCentimetres(), sign = leftHandedSign(), png = solidPng(16, TEXTURE);
const catalog = await createAssetCatalog([asset('plate', importGlb(plate, {unit: 'cm', up: 'z'}).bytes), asset('plate-raw', plate),
  asset('sign', importGlb(sign, {mirror: 'x'}).bytes), asset('sign-raw', sign),
  texturedQuad('tile-a', {width: 1, pngs: [png, png]}), texturedQuad('tile-b', {width: 2, pngs: [png, png]})]);
// The sign faces −Z: half a turn shows it to the camera.
const level = (id, plate) => ({id, document: {format: 'this.world/1', scene: {version: '2', camera: view, lights: [{kind: 'ambient'}],
  nodes: [{id: 'plate', asset: plate}, {id: 'left', asset: 'tile-a', position: [-2.5, 0, 0]}, {id: 'right', asset: 'tile-b', position: [.8, 0, 0]},
    {id: 'sign', asset: 'sign', position: [-2.5, 1.2, 0], rotation: [0, 180, 0]}, {id: 'sign-back', asset: 'sign', position: [.5, 1.2, 0]},
    {id: 'sign-raw', asset: 'sign-raw', position: [2.5, 1.2, 0], rotation: [0, 180, 0]}]}}});
const text = await cookLevelPack([level('gallery', 'plate'), level('unconverted', 'plate-raw')], {assetCatalog: catalog, format});
const offline = await loadPackedLevel(text, 'gallery', {format});
// The same breathing plate twice: as it was written, and as gltfpack packed it, expanded.
const alive = await createAssetCatalog([asset('breath', breathGlb()), asset('breath-packed', (await expandGlb(packedBytes('breath-cc'))).bytes)], {}, POSITION_MORPH_PROFILE);
const living = await cookLevelPack([{id: 'breathing', document: {format: 'this.world/1', scene: {version: '2', camera: view, lights: [{kind: 'ambient'}],
  nodes: [{id: 'plain', asset: 'breath', position: [-2.5, 0, 0]}, {id: 'packed', asset: 'breath-packed', position: [.5, 0, 0]}]}}}], {assetCatalog: alive, format: POSITION_MORPH_LEVEL_PACK_FORMAT});

async function witness(engine) {
  const requests = [], display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    requests.push(pathname);
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; img-src blob: data:; connect-src blob: data:; worker-src blob:; base-uri 'none'"}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink'});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    const state = () => browser.evaluate(() => document.getElementById('result').textContent);
    for (let k = 0; await state() !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: ' + await state() + ', refused ' + requests.filter(path => !allowed(path))); await new Promise(done => setTimeout(done, 100)); }
    const call = (name, ...args) => browser.evaluate((name, list) => window.levelPack[name](...list), name, args);
    const show = async (...args) => { const shown = await call('show', ...args); return {...shown, frames: shown.frames.map(frame => Buffer.from(frame, 'base64'))}; };

    // 1. The pack is read by the browser as Node reads it.
    const shown = await show(text, 'gallery', format, WIDTH, HEIGHT), [pixels] = shown.frames;
    assert.equal(shown.lost, false);
    assert.equal(shown.fingerprint, offline.fingerprint, 'the level digest is checked in the browser and is the one Node finds');
    assert.deepEqual(shown.assets, ['plate', 'sign', 'sign-raw', 'tile-a', 'tile-b'], 'only the closure of this level is decoded');
    assert.deepEqual(shown.textures.map(({sha256, bytes, assets}) => ({sha256, bytes, assets})), offline.textures);
    assert.equal(shown.textures.length, 1);
    assert.deepEqual(shown.textures[0].assets, ['tile-a', 'tile-b'], 'one texture record serves both tiles');

    // And a file that gltfpack packed is made plain by the page as by Node: the same bytes, whichever the engine, and so the same digest to approve.
    for (const name of ['breath-cc', 'wave-cc']) assert.equal(await call('expand', Buffer.from(packedBytes(name)).toString('base64')), createHash('sha256').update((await expandGlb(packedBytes(name))).bytes).digest('hex'), name);

    // 2. The plate drawn in centimetres with Z up stands one metre wide and one metre tall, on the ground.
    covers(region(pixels, PLATE), rectangle(-.5, .5, 0, 1), 'imported plate');
    // 3. Both tiles show the shared picture, each at its own size and place.
    const left = region(pixels, TEXTURE, [0, 300]), right = region(pixels, TEXTURE, [300, WIDTH]);
    covers(left, rectangle(-2.5, -1.5, 0, 1), 'left tile');
    covers(right, rectangle(.8, 2.8, 0, 1), 'right tile');
    // It was decoded once and uploaded once, for two assets of two materials that hold it twice each; and all of it goes away.
    assert.deepEqual({decoded: shown.gl.decoded, uploads: shown.gl.uploads}, {decoded: 1, uploads: 1}, 'one picture, one upload');
    assert.deepEqual([shown.gl.closed, shown.gl.deleted], [1, shown.gl.created], 'the picture is closed and every WebGL texture deleted');
    assert.ok(shown.gl.created >= 1);
    // An asset that comes after the first frame finds the picture there: nothing is decoded or uploaded again.
    const later = await call('later', text, 'gallery', format, ['tile-a', 'tile-b', 'tile-a']);
    assert.deepEqual([later.uploads, later.decoded], [[1, 1, 1], 1], 'a picture already uploaded');

    // 4. The sign of a left-handed program reads as it was drawn: its flag on the right, three quarters of its square.
    covers(region(pixels, SIGN, [0, 200]), rectangle(-2.5, -1.5, 1.2, 2.2, .75), 'sign');
    covers(region(pixels, SIGN, [100, 200]), rectangle(-2, -1.5, 1.7, 2.2), 'its flag');
    assert.equal(region(pixels, SIGN, [200, 400]).count, 0, 'and it has one side: from behind, nothing');
    // Read as right-handed, the same file is its reflection: the flag is on the left.
    covers(region(pixels, SIGN, [400, 500]), rectangle(1.5, 2, 1.7, 2.2), 'the flag of the reflection');
    covers(region(pixels, SIGN, [400, WIDTH]), rectangle(1.5, 2.5, 1.2, 2.2, .75), 'the reflection');

    // 5. Control: the plate without the import is read as metres, Y up, and is not that plate.
    const [raw] = (await show(text, 'unconverted', format, WIDTH, HEIGHT)).frames, stray = region(raw, PLATE);
    assert.ok(stray.count === 0 || stray.y1 - stray.y0 < 5, 'the unconverted plate lies edge-on, a hundred metres wide: ' + JSON.stringify(stray));
    covers(region(raw, TEXTURE, [0, 300]), rectangle(-2.5, -1.5, 0, 1), 'left tile, other level');

    // 6. Two weights animated through the pack: a parallelogram whose top edge rises and leans, at each tick, against its formula.
    const ticks = [0, 12, 30, 45, 60, 85, 110], heights = [];
    for (const [clip, held] of [['Breathe', false], ['Snap', true]]) {
      const {frames, lost} = await show(living, 'breathing', POSITION_MORPH_LEVEL_PACK_FORMAT, WIDTH, HEIGHT, {clip, ticks});
      assert.equal(lost, false);
      ticks.forEach((tick, k) => {
        const {rise, lean} = breathing(tick / 60, held);
        for (const [name, x, span] of [['as written', -2.5, [0, 300]], ['packed by gltfpack', .5, [300, WIDTH]]]) {
          const found = region(frames[k], PLATE, span);
          covers(found, rectangle(x, x + 1 + .5 * lean, 0, 1 + rise, 1 / (1 + .5 * lean)), `${clip}, ${name}, tick ${tick}`);
          if (name === 'as written' && !held) heights.push(found.y1 - found.y0 + 1);
        }
      });
    }

    // 7. A pack that was touched is refused by the browser, before anything is drawn.
    const refusal = (bad, id = 'gallery', as = format) => call('refusal', bad, id, as);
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
    assert.match(await refusal(text, 'gallery', 'this.level-pack/1'), /^level pack: /, 'read as another format: refused');
    assert.match(await refusal(text, 'cellar'), /unknown level ID/);

    // 8. The page fetched code only, tried nothing its policy forbids, and what it decoded came from the text it was handed.
    assert.deepEqual(requests.filter(path => !allowed(path) || !(path.endsWith('.js') || path === fixture)), [], 'unexpected requests');
    assert.deepEqual(await call('troubles'), []);
    console.log(JSON.stringify({browser: browser.version, packBytes: [text, living].map(pack => Buffer.byteLength(pack)), gl: shown.gl, plate: region(pixels, PLATE), left, right, heights, requests: requests.length}));
    console.log(`Level pack browser check: OK (${browser.version})`);
  } finally {
    await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  }
}
for (const engine of process.argv.length > 2 ? process.argv.slice(2) : ['blink']) await witness(engine);
process.exit(0);
