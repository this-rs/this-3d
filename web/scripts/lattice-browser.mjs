// A cloth that falls on a table, a curtain that a ball goes through, and a
// weight on a rope, in a World and in real browsers. The story is, to the last
// bit, the one that Node tells; nothing that a cloth lies on is seen through
// it; and what the views take on the graphics processor they give back.
//
//   node scripts/lattice-browser.mjs [blink] [gecko] [webkit] [--gpu] [--long]
//
// `--gpu` refuses a software rasteriser; `--long` tells more of the story.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createLatticeWorld} from '../src/lattice-world.js';
import {createWorld} from '../src/world.js';
import {drapery, placesOf} from '../support/drapery.mjs';
import {machine, rounded} from '../support/machine.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/drapery.html', options = process.argv.slice(2).filter(name => name.startsWith('--')), hardware = options.includes('--gpu');
const allowed = path => [fixture, '/test/fixtures/webgl-ledger.mjs', '/support/drapery.mjs'].includes(path) ||
  /^\/(?:(?:src|authoring|support|presentation)\/[\w.-]+\.js|node_modules\/(?:three\/build|@dimforge\/rapier3d-compat\/dist)\/[\w./-]+\.m?js)$/.test(path) && !path.includes('..');
const TICKS = options.includes('--long') ? 900 : 240;

const track = [], spent = [], names = [];
const here = await drapery({createWorld, createLatticeWorld, ticks: TICKS, each(state) { names.push(...state.born.map(({spawn}) => spawn.body)); track.push(placesOf(state, names)); spent.push(state.spent); }});
const expected = createHash('sha256').update(JSON.stringify(track)).digest('hex'), middle = [...spent].sort((a, b) => a - b)[spent.length >> 1];
assert.ok(here.broken > 100 && here.shreds > 1, 'the curtain is torn: ' + JSON.stringify(here));

async function witness(engine) {
  const requests = [], display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    requests.push(pathname);
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript', 'Cache-Control': 'no-store'}).end(await readFile(resolve(root, '.' + pathname)));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !hardware, gpu: hardware});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    for (let k = 0; await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: refused ' + requests.filter(path => !allowed(path))); await new Promise(done => setTimeout(done, 100)); }
    const report = await browser.evaluate(options => window.drapery.start(options), {ticks: TICKS, draw: hardware ? 1 : 10});
    assert.equal(report.failure, undefined, report.failure);
    assert.equal(report.error, 0, 'WebGL error');
    // 1. The same story as in Node: where every bead and every body is, at each tick.
    assert.deepEqual([report.ticks, report.digest, report.broken, report.shreds], [TICKS, expected, here.broken, here.shreds]);
    // 2. Nothing that the cloth lies on is seen through it, whether it falls or lies.
    assert.ok(report.through.length === TICKS / 30 && report.through.every(({area, bare}) => area > 50_000 && bare === 0), JSON.stringify(report.through));
    // 3. What the views took is what they give back.
    assert.equal(report.bytes.freed, report.bytes.held);
    if (hardware) assert.ok(!/swiftshader|llvmpipe|software/i.test(report.renderer), 'a graphics processor was expected here: ' + report.renderer);
    assert.ok(['ok', 'unsupported'].includes(report.gpu.status), JSON.stringify(report.gpu));
    if (process.env.THIS_3D_PICTURES) await writeFile(resolve(process.env.THIS_3D_PICTURES, `drapery-${engine}.png`), await browser.screenshot());
    console.log(`Lattice browser check: OK (${browser.version})`);
    console.log(JSON.stringify({browser: browser.version, renderer: report.renderer, ticks: TICKS, broken: report.broken, shreds: report.shreds, through: {checks: report.through.length, bare: 0, area: report.through.at(-1).area}, triangles: report.triangles, bytes: report.bytes, cost: report.cost, gpu: report.gpu, wasm: report.wasm},
      (_, value) => typeof value === 'number' ? rounded(value) : value));
  } finally {
    await browser?.close();
    display?.close();
    await new Promise(done => { server.closeAllConnections?.(); server.close(done); });
  }
}
const engines = process.argv.slice(2).filter(name => !name.startsWith('--'));
console.log(JSON.stringify({machine: machine(), step: rounded(middle)}));
for (const engine of engines.length ? engines : ['blink']) await witness(engine);
