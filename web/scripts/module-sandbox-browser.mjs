// Modules that are not trusted, in real browsers: each runs in a worker of a
// frame without an origin. The same module gives the same world as in Node; a
// loop is ended at its time and the page goes on; nothing a module tries gets
// out. Usage: node scripts/module-sandbox-browser.mjs [blink] [gecko] [webkit]
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openDisplay, openEngine} from './support/engines.mjs';
import {createWorld} from '@this-rs/3d/world';
import {createModuleHost} from '@this-rs/3d/modules';
import {MODULES} from '../test/fixtures/module-sandbox.mjs';
import {yard} from '../support/world-tools-fixture.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/module-sandbox.html';
const allowed = path => path === fixture || path === '/test/fixtures/module-sandbox.mjs' || path === '/support/world-tools-fixture.mjs' ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/[\w./-]+\.m?js)$/.test(path) && !path.includes('..');

// What Node says of the trusted twin, in its own thread: the browser must end on the same numbers.
async function reference(ticks) {
  const world = await createWorld(yard), {requires, trusted} = MODULES.herder;
  const host = createModuleHost(world, {grants: {herder: requires}});
  host.register(trusted);
  for (let i = 0; i < ticks; i++) host.step();
  const told = {visible: world.visible(), state: host.state('herder').state};
  world.dispose();
  return told;
}

async function witness(engine) {
  const requests = [], display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    requests.push(pathname);
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript'}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink'});
    const origin = `http://127.0.0.1:${server.address().port}`;
    await browser.goto(origin + fixture);
    const state = () => browser.evaluate(() => document.getElementById('result').textContent);
    for (let k = 0; await state() !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: ' + await state() + ', refused ' + requests.filter(path => !allowed(path))); await new Promise(done => setTimeout(done, 100)); }
    const call = (name, ...args) => browser.evaluate((name, list) => window.sandbox[name](...list), name, args);

    // 1. The same module, in its cell and in the thread of the page: the same world, to the last bit. And that of
    // Node, up to the last digit of Math.hypot, which engines round each in their way.
    const herded = await call('herd', 60), trusted = await call('trusted', 60), expected = await reference(60);
    assert.deepEqual([herded.state, herded.visible], [trusted.state, trusted.visible], 'sixty ticks end on the same numbers');
    const numbers = value => typeof value === 'number' ? [value] : value && typeof value === 'object' ? Object.keys(value).sort().flatMap(key => numbers(value[key])) : [];
    const [here, there] = [numbers(herded.visible), numbers(expected.visible)], apart = Math.max(...here.map((value, i) => Math.abs(value - there[i])));
    assert.ok(here.length === there.length && here.length > 50 && apart < 1e-9, `${apart} from Node`);
    assert.deepEqual(herded.cells, {started: 1, ended: 0});

    // 2. A loop without end: ended at its time, and the page answered all along.
    const looped = await call('loop', 150);
    assert.deepEqual(looped.reports, ['ok', 'time budget exceeded: ended after 150 ms', 'ok']);
    assert.deepEqual(looped.state, {good: 2});
    assert.ok(looped.tookMillis < 3000, `${looped.tookMillis} ms`);
    assert.ok(looped.beats >= 5, `the page counted ${looped.beats} beats of 10 ms during the 150 of the loop`);
    assert.deepEqual(looped.cells, {started: 2, ended: 1});

    // 3. What a module can reach: nothing that leads out. The page's server hears nothing of it.
    const before = requests.length, tried = await call('probe', origin + '/stolen');
    for (const [name, found] of Object.entries(tried.state)) assert.match(found, /^(?:undefined|refused|null)$/, `${name}: ${found}`);
    assert.ok(Object.keys(tried.state).length >= 12);
    await new Promise(done => setTimeout(done, 300));
    assert.deepEqual(requests.slice(before), [], 'no request left the frame');
    assert.deepEqual(tried.frames, {during: 1, after: 0}, 'the frame of a cell goes with it');

    // 4. Messages out of bounds, forged reads, code that does not parse.
    assert.deepEqual(await call('faults'), ['a message out of bounds', 'a read it was not granted: step', 'a message that is not JSON', 'the code of the module could not be run']);

    const cost = await call('cost', 200);
    console.log(JSON.stringify({browser: browser.version, startMillis: cost.start, tickMillis: cost.tick, readMillis: cost.read, fromNode: apart}));
    console.log(`Module sandbox browser check: OK (${browser.version})`);
  } finally {
    await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  }
}

for (const engine of process.argv.length > 2 ? process.argv.slice(2) : ['blink']) await witness(engine);
process.exit(0);
