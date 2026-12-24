// A figure of 2,006 triangles made into another one of 200,832 in a browser, in a Worker, while the world where it stands goes
// on (`web/examples/detailed-figure`): what is seen changes and nothing else does, a stroke is taken back and made again to the
// byte, and what it all takes is told, with the name of the machine.
//
//   node scripts/detailed-figure-browser.mjs [blink] [gecko] [webkit] [--gpu] [--native=PATH] [--out=DIR]
//
// `--gpu` refuses a software rasteriser. `--native` has the edits done by the `mesh-edit` binary at PATH, through a local
// server, where its WebAssembly was not built. `--out` keeps the pictures.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {STROKES} from '../examples/detailed-figure/figure.mjs';
import {machine, rounded} from '../support/machine.mjs';
import {nativeEditor} from '../support/mesh-editor.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), options = process.argv.slice(2), told = name => options.find(option => option.startsWith(`--${name}=`))?.slice(name.length + 3);
const tracer = existsSync(resolve(root, 'build/optics.wasm')), hardware = options.includes('--gpu'), native = told('native'), out = told('out'), page = '/examples/detailed-figure/index.html';
const allowed = path => !path.includes('..') && /^\/(?:examples\/(?:detailed-figure\/[\w-]+\.(?:mjs|html)|mesh-authoring\/wasm\/mesh_edit(?:_bg)?\.(?:js|wasm))|test\/fixtures\/webgl-ledger\.mjs|build\/optics\.wasm|(?:src|authoring|support|presentation)\/[\w.-]+\.js|node_modules\/(?:three\/build|three\/examples\/jsm|@dimforge\/rapier3d-compat\/dist)\/[\w./-]+\.m?js)$/.test(path);
const edit = native && nativeEditor(native), TYPES = {html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm'};

/** The memory of the processes that this one started, as the system counts it; null where it cannot be known. */
function resident() {
  const {status, stdout} = spawnSync('ps', ['-axo', 'pid=,ppid=,rss=,comm='], {encoding: 'utf8'});
  if (status !== 0) return null;
  const rows = stdout.trim().split('\n').map(line => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, parent, kilobytes, name]) => ({pid: +pid, parent: +parent, bytes: 1024 * kilobytes, name})), ours = new Set([process.pid]);
  for (let grew = true; grew;) { grew = false; for (const {pid, parent} of rows) if (ours.has(parent) && !ours.has(pid)) { ours.add(pid); grew = true; } }
  return rows.filter(({pid, name}) => ours.has(pid) && pid !== process.pid && !/\bps$|Xvfb|driver|mesh-edit/i.test(name)).reduce((sum, {bytes}) => sum + bytes, 0) || null;
}

/** The figure is the same to the byte whoever makes it: the native editor or its WebAssembly, on any processor, and the cook of any engine. */
const MADE = {far: ['3af7886c'], medium: ['e14f6e23'], near: ['d1d4b78c', 'd7df2d05', '0c19ac55', 'f109ffb6', '726429ce', '86a6edae']};
/** What has to be so on every machine. What it costs is told, and not judged. */
function held(report) {
  const {triangles, bytes, digests, undo, steady, replay, world, turns, borders, levels, document, frames, revisions, portrait, left} = report, total = list => list.reduce((sum, value) => sum + value, 0);
  // From about two thousand triangles to about two hundred thousand, in parts that a page admits.
  assert.deepEqual([triangles.start, triangles.even, triangles.far, triangles.medium, triangles.near], [2006, 3138, 12552, 50208, 200832]);
  assert.ok(bytes.near.length === 6 && total(bytes.near) + total(bytes.medium) + total(bytes.far) < 5.5e6, JSON.stringify(bytes));
  for (const [level, starts] of Object.entries(MADE)) assert.deepEqual(digests[level].map(text => text.slice(0, 8)), starts, level);
  // Every revision is another one, shown on the four nodes at a tick of a world that did not stop.
  assert.ok(new Set(revisions.map(({sha256}) => sha256)).size === revisions.length && revisions.length > 10 && revisions.at(-1).strokes === STROKES.length && revisions.every(({triangles, tick}, k) => triangles === 4 * 50208 && (!k || tick > revisions[k - 1].tick)), JSON.stringify(revisions));
  // A stroke taken back gives the bytes of before, made again those of after, and so do the pictures: to the last byte where the engine draws a view twice the same.
  const twice = ({pixels, most}) => steady.pixels ? most <= 2 && pixels < 500 : pixels === 0;
  assert.ok(undo.back && undo.forth && undo.without.pixels > 1000 && undo.without.most > 40 && twice(undo.with) && twice(undo.kept), JSON.stringify({steady, undo}));
  assert.ok(replay.same && replay.near && replay.journal < 1e4, JSON.stringify(replay));
  // Nobody told the world: it is the one that never saw a stroke, and the figure that fell rests on its box.
  assert.ok(world.same && world.hero && world.ticks > 600 && world.fell > .3 && world.fell < .8, JSON.stringify(world));
  // Another outline and another relief, from all around, and no hole nor seam between two parts.
  for (const turn of turns) assert.ok(turn.added > .04 * turn.was && turn.relief > .1 * turn.was && turn.holes === 0 && turn.seam <= 1 && turn.seams < .001 * turn.is && turn.medium < .01 * turn.is && turn.far < .025 * turn.is, JSON.stringify(turn));
  assert.ok(borders.parts === 6 && borders.shared > 1000 && borders.split === 0, JSON.stringify(borders));
  assert.deepEqual(levels.map(({level, triangles}) => [level, triangles]), [['near', 200832], ['medium', 50208], ['far', 12552], ['near', 200832]]);
  // By reference: what the documents say of it does not grow with it.
  assert.ok(document.scene < 2048 && document.hero < 1024, JSON.stringify(document));
  // One picture: of the tracer, of its shader and of Three whose light is traced; the shadows of Three's own materials are those of
  // a map, where something close to what shades it may be lit.
  for (const [way, measured] of Object.entries(portrait.ways)) {
    const {pixels, half, most99, beyond, aside} = measured, [most, share] = {shader: [1, 0], traced: [1, .0002], three: [8, .002]}[way];
    assert.ok(half <= 1 && most99 <= most && beyond <= share * pixels && aside > .05, `${way}, held to ${portrait.reference}: ${JSON.stringify(measured)}`);
  }
  // A software rasteriser draws few of them in the time that the strokes take.
  for (const [name, {frames: count}] of Object.entries(frames)) assert.ok(count >= (name === 'editing' ? 10 : 60), name + ' ' + count);
  assert.deepEqual([left.buffers, left.vertexArrays, left.bufferBytes], [0, 0, 0], JSON.stringify(left));
  return report;
}

/** The page as it is given to people: a press on a figure is a stroke, which is taken back and made again. */
async function byHand(browser, origin) {
  await browser.goto(`${origin}${page}${native ? '?edit=/edit' : ''}`);
  const seen = () => browser.evaluate(() => { const {x, y, width, height} = document.querySelector('canvas').getBoundingClientRect(), [triangles, revision] = [...document.querySelectorAll('dd')].map(({textContent}) => textContent); return {box: [x, y, width, height], status: document.querySelector('[role=status]').textContent, triangles, revision}; });
  const until = async (what, status) => { for (let k = 0; k < 600; k++) { const now = await seen(); if (status.test(now.status)) return now; await new Promise(done => setTimeout(done, 100)); } throw new Error(`by hand, ${what}: ${JSON.stringify(await seen())}`); };
  const {box: [x, y, width, height], ...before} = await until('opened', /^Press on a figure/);
  assert.match(before.triangles, /^2,006 on each of four nodes/);
  // Between the brows of the one in front.
  await browser.press([x + .5 * width, y + .45 * height]);
  const stroked = await until('a stroke', /^A stroke: \d+ ms, and \d+ ticks/);
  assert.ok(stroked.revision !== before.revision && stroked.triangles.startsWith('50,208'), JSON.stringify(stroked));
  const press = name => browser.evaluate(name => { document.querySelector(`button[name=${name}]`).click(); }, name);
  await press('undo'); const undone = await until('undone', /^Undone: /); assert.notEqual(undone.revision, stroked.revision);
  await press('redo'); assert.equal((await until('made again', /^Made again: /)).revision, stroked.revision);
  return {stroke: Number(/: (\d+) ms/.exec(stroked.status)[1])};
}

async function witness(engine) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null, refused = [];
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (native && req.method === 'POST' && pathname === '/edit') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        try { const answer = await edit(Buffer.concat(chunks)); res.writeHead(200, {'Content-Type': 'application/json'}).end(answer); } catch (error) { res.writeHead(422).end(String(error.message)); }
        return;
      }
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': TYPES[pathname.split('.').at(-1)], 'Cache-Control': 'no-store'}).end(body);
    } catch { refused.push(pathname); res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !hardware, gpu: hardware});
    const origin = `http://127.0.0.1:${server.address().port}`;
    await browser.goto(`${origin}${page}?witness${native ? '&edit=/edit' : ''}${tracer ? '&tracer' : ''}`);
    for (let k = 0; !await browser.evaluate(() => window.figure?.ready ?? false); k++) { if (k > 150) throw new Error('The page did not start: refused ' + refused); await new Promise(done => setTimeout(done, 100)); }
    // The page works by itself: it is asked from time to time how far it is, and the system what it takes meanwhile.
    await browser.evaluate(options => { window.outcome = null; window.figure.run(options).then(({report, pictures}) => { window.pictures = pictures; window.outcome = {report}; }, error => { window.outcome = {error: String(error?.stack ?? error)}; }); }, {frames: hardware ? 600 : 120});
    const memory = {}; let outcome = null;
    for (const until = Date.now() + 1.2e6; !outcome;) {
      assert.ok(Date.now() < until, 'it takes too long');
      await new Promise(done => setTimeout(done, 500));
      const now = await browser.evaluate(() => ({phase: window.phase ?? null, outcome: window.outcome}));
      if (now.phase) memory[now.phase] = Math.max(memory[now.phase] ?? 0, resident() ?? 0);
      ({outcome} = now);
    }
    if (outcome.error) throw new Error(`${engine} page: ${outcome.error}`);
    const {report} = outcome, drawnBy = await browser.evaluate(() => { const gl = document.querySelector('canvas').getContext('webgl2'), info = gl?.getExtension('WEBGL_debug_renderer_info'); return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null; });
    report.memory.resident = memory; report.left = await browser.evaluate(() => window.figure.ledger.live());
    if (out) {
      mkdirSync(out, {recursive: true});
      // Rows of what was read from WebGL go up.
      const kept = await browser.evaluate(([width, height]) => {
        const url = (pixels, width, height, up) => { const canvas = Object.assign(document.createElement('canvas'), {width, height}), at = canvas.getContext('2d'), image = at.createImageData(width, height); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) image.data[4 * (y * width + x) + c] = c === 3 ? 255 : pixels[4 * ((up ? height - 1 - y : y) * width + x) + c]; at.putImageData(image, 0, 0); return canvas.toDataURL('image/png'); };
        const {after, detailed, ways} = window.pictures, canvas = document.querySelector('canvas');
        return {after: url(after, canvas.width, canvas.height, true), detailed: url(detailed, canvas.width, canvas.height, true), ...Object.fromEntries(Object.entries(ways).map(([name, pixels]) => [name, url(pixels, width, height, false)]))};
      }, report.portrait.size);
      for (const [name, text] of Object.entries(kept)) writeFileSync(resolve(out, `${engine}-${name}.png`), Buffer.from(text.split(',')[1], 'base64'));
    }
    report.byHand = await byHand(browser, origin);
    if (hardware) assert.ok(drawnBy && !/swiftshader|llvmpipe|software|basic render/i.test(drawnBy), 'not a graphics processor: ' + drawnBy);
    return {engine: browser.version, drawnBy, ...held(report)};
  } finally { await browser?.close(); server.close(); display?.close(); }
}

const engines = options.filter(name => !name.startsWith('--')), reports = [];
for (const engine of engines.length ? engines : ['blink']) {
  const report = await witness(engine);
  console.log(JSON.stringify(report, (_, value) => typeof value === 'number' && !Number.isInteger(value) ? rounded(value) : value, 1));
  reports.push(report);
}
console.log(JSON.stringify({machine: machine(), editor: native ? 'native' : 'WebAssembly', engines: reports.map(({engine}) => engine)}));
console.log('A figure that is sculpted in a page: OK');
