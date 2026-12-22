// The tools of a world outside Node: the editor, the inspector and the profile
// in real browsers, the native runner when there is one, and what they cost on
// the machine that runs this, named in the report.
//
//   node scripts/world-tools-browser.mjs [blink] [gecko] [webkit] [--budget] [--gpu]
//
// A trace taken in the browser is put against Node's, and against that of the
// native runner named by THIS_3D_NATIVE_RUNNER, by `firstDivergence` itself.
// `--budget` compares Node's figures with the thresholds written below; `--gpu`
// refuses a software rasteriser.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createWorldEditor} from '../authoring/world-editor.js';
import {createWorldInspector, firstDivergence} from '../authoring/world-inspect.js';
import {createWorld} from '../src/world.js';
import {machine, rounded} from '../support/machine.mjs';
import {measureEditing, measureInspection} from '../support/world-tools-bench.mjs';
import {walk, yard} from '../support/world-tools-fixture.mjs';
import {makePortableTrace} from '../test/support/portable-world-trace.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

// Median milliseconds in Node for 256 bodies that never sleep, fixed on 2026-12-22 for the profile "GitHub-hosted
// ubuntu-latest, Node 24" before it ever ran this: about four times what a two-core virtual machine (Node 22) had taken.
const BUDGET = {keptMillis: 6, contactsMillis: 12, solverMillis: 20, entitiesMillis: 14, refuseMillis: 100};
const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/world-tools.html', options = process.argv.slice(2).filter(name => name.startsWith('--')), hardware = options.includes('--gpu');
const allowed = path => path === fixture || ['/support/world-tools-bench.mjs', '/support/world-tools-fixture.mjs', '/test/support/portable-world-trace.mjs'].includes(path) ||
  /^\/(?:(?:src|authoring)\/[\w.-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/[\w./-]+\.m?js)$/.test(path) && !path.includes('..');

const sphere = {kind: 'sphere', radius: .2}, pad = {kind: 'box', halfExtents: [.5, .25, .5]};
const batches = [[{kind: 'setBody', id: 'ball', body: {mode: 'dynamic', shape: sphere, restitution: .8}}, {kind: 'setBody', id: 'pad', body: {mode: 'fixed', shape: pad, restitution: .8}},
  {kind: 'rename', id: 'puck', to: 'disc'}, {kind: 'reparent', id: 'handle', parent: 'base'}, {kind: 'setScene', title: 'Yard'}],
[{kind: 'setTransform', id: 'puck', position: [-2, .1, 0]}, {kind: 'removeMaterial', id: 'paint'}]];
const portable = JSON.parse(await readFile(new URL('../examples/native-conformance/fixture.json', import.meta.url)));

// The same work, here.
function edited(document) {
  const editor = createWorldEditor(document);
  return {seen: batches.map(batch => { const {ok, findings, changes, document} = editor.preview(batch); return {ok, findings, changes, document}; }), revision: editor.commit(0, batches[0]).revision, after: editor.snapshot()};
}
async function traced(document, ticks) {
  const world = await createWorld(document, {contacts: true}), inspector = createWorldInspector(world, document, {budget: {bytes: 1 << 22}}), records = [];
  try { for (let i = 0; i < ticks; i++) { inspector.step(walk(world)); records.push(inspector.capture({entities: true, contacts: true, solver: true})); } return records; } finally { world.dispose(); }
}
const here = edited(yard), lively = here.after, trace = await traced(lively, 240), calm = await traced(yard, 240);
assert.deepEqual(here.seen[1].findings, [{command: 1, path: 'document', message: 'node.material: invalid value', place: {path: 'scene.nodes[1]', id: 'crate'}}]);
const web = await makePortableTrace(createWorld, portable);

// The native runner, a process that knows nothing of JavaScript: its frames are records with a tick, as any trace.
const runner = process.env.THIS_3D_NATIVE_RUNNER, native = document => JSON.parse(execFileSync(runner, [], {input: JSON.stringify(document), encoding: 'utf8', timeout: 20_000}));
let nativeFrames = null, tighter = null;
if (runner) {
  nativeFrames = native(portable).frames;
  // One centimetre is what the two are held to at the impact of the ball; closer, they part there and nowhere before.
  assert.equal(firstDivergence(nativeFrames, web.frames, {tolerance: .01}), null);
  tighter = firstDivergence(nativeFrames, web.frames, {tolerance: 2e-5});
  // An edit made by the editor is found at the tick where it first shows, from either side of the language.
  const heavy = structuredClone(portable), editor = createWorldEditor(portable.world);
  editor.commit(0, [{kind: 'setTransform', id: 'ball', position: [0, 3.1, 0]}]);
  heavy.world = editor.snapshot();
  const parted = firstDivergence(nativeFrames, (await makePortableTrace(createWorld, heavy)).frames, {tolerance: .01}), mirrored = firstDivergence(native(heavy).frames, web.frames, {tolerance: .01});
  assert.deepEqual([parted.tick, parted.path, mirrored.tick, mirrored.path], [1, 'poses[0].position[1]', 1, 'poses[0].position[1]']);
  assert.ok(Math.abs(parted.b - parted.a - .1) < 1e-4 && Math.abs(mirrored.a - mirrored.b - .1) < 1e-4);
  console.log(JSON.stringify({native: 'OK', closerThanTwentyMicrometres: tighter}));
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
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !hardware, gpu: hardware});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    const state = () => browser.evaluate(() => document.getElementById('result').textContent);
    for (let k = 0; await state() !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: ' + await state() + ', refused ' + requests.filter(path => !allowed(path))); await new Promise(done => setTimeout(done, 100)); }
    const call = (name, ...args) => browser.evaluate((name, list) => window.tools[name](...list), name, args);

    // 1. The editor: the same candidate, the same account, the same author of the refusal.
    assert.deepEqual(await call('edit', yard, batches), here);

    // 2. The inspector: Node's trace, to the last bit or, where the engine rounds its own way, to a billionth of a metre.
    const told = await call('trace', lively, 240), exact = firstDivergence(trace, told.records, {ignore: ['cost']});
    assert.equal(firstDivergence(trace, told.records, {ignore: ['cost'], tolerance: 1e-9}), null);
    // The edit itself is found: the first tick at which the ball leaves the pad, in the browser as in Node.
    const bounce = firstDivergence(calm, (await call('trace', {...yard, simulation: {...yard.simulation, bodies: yard.simulation.bodies.map(body => ['ball', 'pad'].includes(body.id) ? {...body, restitution: .8} : body)}}, 60)).records.concat(calm.slice(60)), {ignore: ['cost'], tolerance: 1e-9});
    assert.deepEqual([bounce.tick, bounce.path.startsWith('entities[4].')], [32, true], JSON.stringify(bounce));

    // 3. The profile: the parts are the whole, the physics holds pages of 64 KiB, the heap is told or it is not.
    const {parts, wasmBytes, heap} = told, sum = ['admit', 'actors', 'solve', 'settle', 'sense', 'report'].reduce((total, name) => total + parts[name], 0);
    assert.equal(parts.steps, 240);
    assert.ok(Math.abs(sum - parts.total) < 1e-6 && parts.total > 0, JSON.stringify(parts));
    assert.ok(wasmBytes > 65536 && wasmBytes % 65536 === 0, `${wasmBytes} bytes`);

    // 4. The native runner against this browser.
    if (nativeFrames) assert.equal(firstDivergence(nativeFrames, (await call('portable', portable)).frames, {tolerance: .01}), null);

    // 5. The GPU, where the browser lets it be timed: sixteen times the work is several times the time.
    const gpu = await call('gpu', 24);
    assert.ok(!gpu.error, `WebGL error ${gpu.error}`);
    if (gpu.status === 'ok') {
      const {light, heavy} = gpu.passes;
      assert.ok(light.samples > 0 && heavy.samples > 0 && heavy.median > 3 * light.median, JSON.stringify(gpu));
    } else assert.equal(gpu.status, 'unsupported');
    if (hardware) assert.ok(gpu.renderer && !/swiftshader|llvmpipe|software/i.test(gpu.renderer), 'a graphics processor was expected here: ' + gpu.renderer);

    const rows = [];
    for (const bodies of [16, 64, 256]) rows.push({...await call('inspection', {bodies, rounds: 5, least: 30}), ...await call('editing', {bodies, rounds: 5, least: 30})});
    console.log(`World tools browser check: OK (${browser.version})`);
    return {where: browser.version, partsFromNode: exact && {tick: exact.tick, path: exact.path, by: Math.abs(exact.a - exact.b)}, heap: heap?.source ?? null, wasmMB: rounded(wasmBytes / 2 ** 20),
      stepParts: Object.fromEntries(Object.entries(parts).filter(([, value]) => typeof value === 'number').map(([name, value]) => [name, rounded(value)])), gpu, rows: rows.map(tidy)};
  } finally {
    await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  }
}
const tidy = row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, rounded(value)]));

const rows = [];
for (const bodies of [16, 64, 256]) rows.push({...await measureInspection({bodies}), ...measureEditing({bodies})});
const reports = [{where: 'node ' + process.version, rows: rows.map(tidy)}];
for (const engine of process.argv.slice(2).filter(name => !name.startsWith('--'))) reports.push(await witness(engine));
console.log(JSON.stringify({profile: machine(), reports}, null, 1));
if (options.includes('--budget')) {
  const over = Object.entries(BUDGET).filter(([name, most]) => rows[2][name] > most).map(([name, most]) => `${name} ${rounded(rows[2][name])}, ${most} allowed`);
  if (over.length) { console.error('World tools budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('World tools budget: OK');
}
process.exit(0);
