// A bust that nods and looks about, given curls and horns in a browser while it does (`web/examples/moving-figure`): it goes on
// where it was with each file that takes the place of the one before, the file of before gives back its very picture, its parts do
// not come open, and its levels keep one outline. What it takes is told, with the name of the machine.
//
//   node scripts/moving-figure-browser.mjs [blink] [gecko] [webkit] [--gpu] [--native=PATH] [--out=DIR]
//
// `--gpu` refuses a software rasteriser. `--native` has the edits done by the `mesh-edit` binary at PATH, through a local
// server, where its WebAssembly was not built. `--out` keeps the pictures.
import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {FEWER, FROM, STROKES} from '../examples/moving-figure/figure.mjs';
import {machine, rounded} from '../support/machine.mjs';
import {serveFigure} from './support/figure-server.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const options = process.argv.slice(2), told = name => options.find(option => option.startsWith(`--${name}=`))?.slice(name.length + 3), hardware = options.includes('--gpu'), native = told('native'), out = told('out'), page = '/examples/moving-figure/index.html';

/** The same bytes whoever makes them: the native editor or its WebAssembly, on any processor, and the cook of any engine. */
const MADE = {start: 'bacfc42b', live: '39fcf98a', near: '6643c3a4', medium: '305b90ce', far: '6271c5ed'};
// A level may stand for the finest where what it has not of its outline is less than a pixel of the page: 540 of them for what is
// seen in 36 degrees. Written on 24 December 2026, before the first of them was drawn.
const PIXEL = away => 2 * away * Math.tan(18 * Math.PI / 180) / 540;
/** What has to be so on every machine. What it costs is told, and not judged. */
function held(report) {
  const {triangles, digests, bones, frames, revisions, undo, steady, world, replay, looks, torn, left} = report;
  assert.deepEqual([triangles.start, triangles.live, triangles.near], [3138, 12552, 50208]); for (const [name, most] of Object.entries(FEWER)) assert.ok(triangles[name] <= most && triangles[name] > .9 * most, name + ' ' + triangles[name]);
  for (const [level, start] of Object.entries(MADE)) assert.equal(digests[level].slice(0, 8), start, level);
  assert.deepEqual(bones, ['stand', 'neck', 'head', 'ear-left', 'ear-right']);
  // Each file is another one, shown on the four nodes at a tick of a world that did not stop.
  assert.ok(new Set(revisions.map(({sha256}) => sha256)).size === revisions.length && revisions.length > 10 && revisions.at(-1).strokes === STROKES.length && revisions.every(({triangles, tick}, k) => triangles === 4 * 12552 && (!k || tick > revisions[k - 1].tick)), JSON.stringify(revisions));
  // Put back at three moments of its clip, the file of before gives the picture of before, and that of a figure which nobody touched.
  const twice = ({pixels, most}) => steady.pixels ? most <= 2 && pixels < 500 : pixels === 0;
  // That one is drawn in another context, where WebKit may have one pixel of half a million otherwise.
  for (const {tick, changed, back, control} of undo) assert.ok(changed.pixels > 1000 && changed.most > 40 && twice(back) && (twice(control) || control.pixels <= 2), `tick ${tick}: ${JSON.stringify({steady, changed, back, control})}`);
  assert.ok(new Set(undo.map(({tick}) => tick)).size === 3 && world.same && world.ticks > 300 && replay.same, JSON.stringify({world, replay}));
  // From four sides at seven moments: its parts cover what the same surface does in one piece, to the last pixel, and are lit as it is.
  for (const look of looks) {
    assert.ok(look.covers > 40_000 && look.holes === 0 && look.seam <= 1, JSON.stringify(look));
    for (const level of ['medium', 'far']) assert.ok(look[level].furthest <= PIXEL(FROM[level]), `${level} is ${look[level].furthest} m off, ${PIXEL(FROM[level])} for a pixel at ${FROM[level]} m: ${JSON.stringify(look)}`);
  }
  assert.ok(looks.length === 28 && torn.looks === 28 && torn.open === 28, 'the parts of the one that was torn are not seen to come open: ' + JSON.stringify(torn));
  for (const [name, {frames: count}] of Object.entries(frames)) assert.ok(count >= (name === 'editing' ? 10 : 60), name + ' ' + count);
  assert.deepEqual([left.buffers, left.vertexArrays, left.bufferBytes], [0, 0, 0], JSON.stringify(left));
  return report;
}

/** The page as it is given to people: a press on a figure that looks about is a stroke, which is taken back and made again. */
async function byHand(browser, origin) {
  await browser.goto(`${origin}${page}${native ? '?edit=/edit' : ''}`);
  const seen = () => browser.evaluate(() => { const {x, y, width, height} = document.querySelector('canvas').getBoundingClientRect(), [triangles, revision] = [...document.querySelectorAll('dd')].map(({textContent}) => textContent); return {box: [x, y, width, height], status: document.querySelector('[role=status]').textContent, triangles, revision}; });
  const within = async (status, tenths) => { for (let k = 0; k < tenths; k++) { const now = await seen(); if (status.test(now.status)) return now; await new Promise(done => setTimeout(done, 100)); } return null; };
  const until = async (what, status) => await within(status, 600) ?? Promise.reject(new Error(`by hand, ${what}: ${JSON.stringify(await seen())}`));
  const {box: [x, y, width, height], ...before} = await until('opened', /^Press on a figure/);
  // The figure moves, and a page that takes long to draw may hear a half of what the hand does: whoever sees no stroke presses again.
  for (let k = 0; k < 3; k++) { await browser.press([x + .5 * width, y + .47 * height]); if (await within(/^A stroke/, 100)) break; }
  const stroked = await until('a stroke', /^A stroke: \d+ ms, and \d+ ticks/);
  assert.ok(stroked.revision !== before.revision && stroked.triangles.startsWith('12,552'), JSON.stringify(stroked));
  const press = name => browser.evaluate(name => { document.querySelector(`button[name=${name}]`).click(); }, name);
  await press('undo'); const undone = await until('undone', /^Undone: /); assert.notEqual(undone.revision, stroked.revision);
  await press('redo'); assert.equal((await until('made again', /^Made again: /)).revision, stroked.revision);
  return {stroke: Number(/: (\d+) ms/.exec(stroked.status)[1])};
}

async function witness(engine) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null, {origin, refused, close} = await serveFigure({native});
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !hardware, gpu: hardware});
    await browser.goto(`${origin}${page}?witness${native ? '&edit=/edit' : ''}`);
    for (let k = 0; !await browser.evaluate(() => window.figure?.ready ?? false); k++) { if (k > 150) throw new Error('The page did not start: refused ' + refused); await new Promise(done => setTimeout(done, 100)); }
    await browser.evaluate(options => { window.outcome = null; window.figure.run(options).then(({report, pictures}) => { window.pictures = pictures; window.outcome = {report}; }, error => { window.outcome = {error: String(error?.stack ?? error)}; }); }, {frames: hardware ? 600 : 60});
    let outcome = null;
    for (const until = Date.now() + 1.2e6; !outcome; await new Promise(done => setTimeout(done, 500))) { assert.ok(Date.now() < until, 'it takes too long'); outcome = await browser.evaluate(() => window.outcome); }
    if (outcome.error) throw new Error(`${engine} page: ${outcome.error}`);
    const {report} = outcome, drawnBy = await browser.evaluate(() => { const gl = document.querySelector('canvas').getContext('webgl2'), info = gl?.getExtension('WEBGL_debug_renderer_info'); return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null; });
    report.left = await browser.evaluate(() => window.figure.ledger.live());
    if (out) {
      mkdirSync(out, {recursive: true});
      // Rows of what was read from WebGL go up.
      const kept = await browser.evaluate(() => { const {width, height} = document.querySelector('canvas'); return Object.fromEntries(Object.entries(window.pictures).map(([name, pixels]) => { const canvas = Object.assign(document.createElement('canvas'), {width, height}), at = canvas.getContext('2d'), image = at.createImageData(width, height); for (let y = 0; y < height; y++) image.data.set(pixels.subarray(4 * width * (height - 1 - y), 4 * width * (height - y)), 4 * width * y); for (let k = 3; k < image.data.length; k += 4) image.data[k] = 255; at.putImageData(image, 0, 0); return [name, canvas.toDataURL('image/png')]; })); });
      for (const [name, text] of Object.entries(kept)) writeFileSync(resolve(out, `${engine}-${name}.png`), Buffer.from(text.split(',')[1], 'base64'));
    }
    console.error(JSON.stringify(report.digests));
    held(report); report.byHand = await byHand(browser, origin);
    if (hardware) assert.ok(drawnBy && !/swiftshader|llvmpipe|software|basic render/i.test(drawnBy), 'not a graphics processor: ' + drawnBy);
    const {looks, ...rest} = report, worst = name => Math.max(...looks.map(look => look[name].furthest));
    return {engine: browser.version, drawnBy, ...rest, revisions: report.revisions.length, looks: {count: looks.length, covers: Math.min(...looks.map(({covers}) => covers)), medium: 1000 * worst('medium'), far: 1000 * worst('far'), allowed: {medium: 1000 * PIXEL(FROM.medium), far: 1000 * PIXEL(FROM.far)}}};
  } finally { await browser?.close(); await close(); display?.close(); }
}

const engines = options.filter(name => !name.startsWith('--')), reports = [];
for (const engine of engines.length ? engines : ['blink']) {
  const report = await witness(engine);
  console.log(JSON.stringify(report, (_, value) => typeof value === 'number' && !Number.isInteger(value) ? rounded(value) : value, 1));
  reports.push(report);
}
console.log(JSON.stringify({machine: machine(), editor: native ? 'native' : 'WebAssembly', engines: reports.map(({engine}) => engine)}));
console.log('A figure that is sculpted while it moves: OK');
