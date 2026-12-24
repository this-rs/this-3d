// An open country in real browsers: tiles read over HTTP by a worker, laid as
// ground around whoever moves and shown farther out at several levels, in a
// frame that follows. What is seen is what is solid, no crack shows between
// two levels, what the streams say they take is what WebGL was given, and the
// journey is, to the last bit, the one Node makes with everything there in time.
//
//   node scripts/open-country-browser.mjs [blink] [gecko] [webkit] [--gpu] [--long]
//
// `--gpu` refuses a software rasteriser, and then the time of the graphics
// processor is part of what is asked for where the browser can tell it.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createWorld} from '../src/world.js';
import {tileFile} from '../support/country-fixture.mjs';
import {createLibrary, journey, journeyDocument} from '../support/country-journey.mjs';
import {machine, rounded} from '../support/machine.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/open-country.html', options = process.argv.slice(2).filter(name => name.startsWith('--')), hardware = options.includes('--gpu');
const allowed = path => [fixture, '/test/fixtures/webgl-ledger.mjs', '/support/country-fixture.mjs'].includes(path) ||
  /^\/(?:(?:src|authoring|support|presentation)\/[\w.-]+\.js|node_modules\/(?:three\/build|@dimforge\/rapier3d-compat\/dist)\/[\w./-]+\.m?js)$/.test(path) && !path.includes('..');
const TICKS = options.includes('--long') ? 5400 : 1500, BEYOND = 128, DELAY = 12;
const ground = {loadRadius: 2, keepRadius: 3, maxResident: 60, maxLoading: 10}, view = {levels: [1, 3, 6], keepRadius: 7, maxResident: 225, maxLoading: 12, maxReplacing: 6, maxPublishing: 6};

// The same journey here first: how the ball is pushed, and where that takes it.
const library = createLibrary(), pushes = [], track = [], world = await createWorld(journeyDocument(), {journalLimit: 0});
await journey(world, {ticks: TICKS, library, ground, beyond: BEYOND, each({commands: [{observedAt, ...command}], wrenches}) {
  pushes.push({command, wrenches: wrenches.map(({atTick, ...row}) => row)});
  track.push([world.pose('rover').position, world.pose('walker').position, world.origin]);
}});
world.dispose();
const expected = createHash('sha256').update(JSON.stringify(track)).digest('hex'), end = track.at(-1), metres = end[0][0] + end[2][0], frames = new Set(track.map(([, , origin]) => String(origin))).size;
assert.ok(frames > 4, 'frames: ' + frames);

// And, to see what a worker is for, sixteen tiles of 128 by 128 cells each: level 9 is theirs.
const BIG = Array.from({length: 16}, (_, k) => [1000 + k, 0]), big = new Map(BIG.map(cell => [String(cell), tileFile(cell, 0, {cells: 128, steps: [1]})]));

async function witness(engine) {
  const requests = [], tiles = new Map(), display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    requests.push(pathname);
    try {
      const tile = /^\/cells\/(-?\d+)_(-?\d+)_(\d)\.t3d$/.exec(pathname);
      if (req.method !== 'GET' || !tile && !allowed(pathname)) throw new Error('not served');
      // As far away as a server of the same town.
      if (tile) { tiles.set(pathname, (tiles.get(pathname) ?? 0) + 1); await new Promise(done => setTimeout(done, DELAY)); }
      const body = tile?.[3] === '9' ? big.get(tile[1] + ',' + tile[2]) : tile ? library([+tile[1], +tile[2]], +tile[3]) : await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : tile ? 'application/octet-stream' : 'text/javascript', 'Content-Length': body.length, 'Cache-Control': 'no-store'}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !hardware, gpu: hardware});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    const state = () => browser.evaluate(() => document.getElementById('result').textContent);
    for (let k = 0; await state() !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: refused ' + requests.filter(path => !path.startsWith('/cells/') && !allowed(path))); await new Promise(done => setTimeout(done, 100)); }
    const start = async more => { const report = await browser.evaluate(options => window.country.start(options), {journey: {document: journeyDocument(), ticks: TICKS, pushes, beyond: BEYOND}, ground, view, ...more}); assert.equal(report.failure, undefined, report.failure); assert.equal(report.error, 0, 'WebGL error'); return report; };

    const report = await start({draw: hardware ? 1 : 6});
    // 1. The world is the one that Node makes: files that come when they come change nothing in it.
    assert.deepEqual([report.ticks, report.digest], [TICKS, expected]);
    // 2. What is seen is what is solid, all around the ball, every sixty ticks.
    assert.ok(report.seen.checks >= TICKS / 60 - 2 && report.seen.rays > 900 * report.seen.checks && report.seen.late + report.seen.coarse < .2 * report.seen.rays, JSON.stringify(report.seen));
    assert.ok(report.seen.worst < 2e-3, `seen and solid part by ${report.seen.worst} m`);
    // 3. No crack: below the line of the hills no pixel is sky, whatever levels meet there.
    assert.ok(report.cracks.length === report.seen.checks && report.cracks.every(({holes, ground}) => holes === 0 && ground > 16 * 640 * 100), JSON.stringify(report.cracks));
    // 4. No file was asked for twice at a time nor in vain: what did not reach the server was given up before it left. And what the streams told of their memory was so at every frame (the page compares).
    const {loaded, stats} = report, unsent = loaded.asked - loaded.cached - [...tiles.values()].reduce((sum, n) => sum + n, 0);
    assert.ok(unsent >= 0 && unsent <= loaded.cancelled, `${unsent} requests never came, ${loaded.cancelled} were given up`);
    assert.deepEqual([loaded.failed, loaded.retried, report.left, report.shared], [0, 0, 0, 0]);
    assert.ok(report.bytes.checks === report.frames && stats.view.bytes.gpu.peakResident > 1e5);
    // The memory of the engine is that of the ground that is there, not of all that was. How much of it is there at once depends on
    // when files come: for each tile more than there ever was, 16 kB at the most, and a page; and once there are no more, it does
    // not grow, however many come and go.
    const {memory} = report, [start] = memory, most = memory.find(({tiles}) => tiles === memory.at(-1).tiles);
    assert.ok(memory.every(({wasm, tiles}) => wasm <= start.wasm + 65536 + 16384 * (tiles - start.tiles)) && memory.at(-1).wasm <= 1.1 * most.wasm, JSON.stringify(memory));
    // 5. The graphics processor, where it can be asked.
    if (hardware) assert.ok(!/swiftshader|llvmpipe|software/i.test(report.renderer), 'a graphics processor was expected here: ' + report.renderer);
    assert.ok(['ok', 'unsupported'].includes(report.gpu.status), JSON.stringify(report.gpu));
    if (report.gpu.status === 'ok') assert.ok(report.gpu.passes.country.samples > .5 * report.frames, JSON.stringify(report.gpu));

    // The same without skirts: the cracks are there, so the check sees them.
    const bare = await start({skirts: false, draw: 12});
    assert.equal(bare.digest, expected);
    assert.ok(bare.cracks.some(({holes}) => holes > 0), 'no crack shows without skirts: ' + JSON.stringify(bare.cracks));
    // What a worker is for: how long the page is held while big tiles come, with one and without.
    // The best of three of each: what else the machine does makes a hold longer, never shorter.
    const holding = {};
    for (const workers of [1, 0]) {
      const tries = [];
      for (let k = 0; k < 3; k++) { tries.push(await browser.evaluate(options => window.country.held(options), {workers, tiles: BIG})); assert.equal(tries[k].failure, undefined); }
      holding[workers ? 'worker' : 'alone'] = tries.sort((a, b) => a.longest - b.longest)[0];
    }
    assert.ok(holding.worker.longest < .7 * holding.alone.longest, JSON.stringify(holding));

    const each = ({loaded: {ms, loaded}}) => Object.fromEntries(Object.entries(ms).map(([phase, total]) => [phase, total / loaded]));
    console.log(`Open country browser check: OK (${browser.version})`);
    console.log(JSON.stringify({browser: browser.version, renderer: report.renderer, metres, frames, ticks: TICKS, tiles: loaded.loaded, bytes: loaded.bytes, requests: tiles.size, holds: report.holds, waited: report.waited,
      seen: report.seen, cracks: {checks: report.cracks.length, holes: 0, without: Math.max(...bare.cracks.map(({holes}) => holes))}, ground: stats.ground.bytes, view: stats.view.bytes, resident: [stats.ground.peakResident, stats.view.peakResident],
      perTile: each(report), holding, publishing: report.cost.publishing, quiet: report.cost.quiet, drawing: report.cost.drawing, gpu: report.gpu, wasm: report.wasm, heap: memory.map(({heap}) => heap)}, (_, value) => typeof value === 'number' ? rounded(value) : value));
  } finally {
    await browser?.close();
    display?.close();
    await new Promise(done => { server.closeAllConnections?.(); server.close(done); });
  }
}
const engines = process.argv.slice(2).filter(name => !name.startsWith('--'));
console.log(JSON.stringify({machine: machine()}));
for (const engine of engines.length ? engines : ['blink']) await witness(engine);
