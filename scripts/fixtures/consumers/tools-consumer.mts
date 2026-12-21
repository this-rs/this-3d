// The engine's tools from a fresh install, through public entry points only:
// edit a world document outside any engine, build the world, inspect it,
// replay its journal, then run an authorised test module. No Three, no file,
// no network.
import assert from 'node:assert/strict';
import {createWorld, validateWorldDocument, type TickReceipt, type WorldDocument} from '@this-rs/3d/world';
import {createWorldEditor, type WorldEditCommand, type WorldEditFinding} from '@this-rs/3d/world-editor';
import {createWorldInspector, firstDivergence, type Capture, type UnavailableCapture} from '@this-rs/3d/world-inspect';
import {createModuleHost, MODULE_API, type ModuleDefinition} from '@this-rs/3d/modules';

const cube = (size: number) => ({kind: 'box' as const, width: size, height: size, depth: size});
const source: WorldDocument = {format: 'this.world/1', scene: {version: '2',
  materials: [{id: 'paint', baseColor: '#cc3322'}],
  nodes: [
    {id: 'pad', position: [0, .25, 0], primitive: {kind: 'box', width: 1, height: .5, depth: 1}},
    {id: 'ball', position: [0, 2, 0], primitive: {kind: 'sphere', radius: .2}, material: 'paint'},
    {id: 'crate', position: [2, .25, 0], primitive: cube(.5)},
    {id: 'walker', position: [-3, 0, 2], primitive: {kind: 'sphere', radius: .35}}]},
  simulation: {actors: [{id: 'walker', speed: 2}], bodies: [
    {id: 'pad', mode: 'fixed', shape: {kind: 'box', halfExtents: [.5, .25, .5]}},
    {id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius: .2}},
    {id: 'crate', mode: 'dynamic', shape: {kind: 'box', halfExtents: [.25, .25, .25]}}]}};

// 1. Edit. A refused batch says where; nothing moves until a commit.
const editor = createWorldEditor(source);
const bad: WorldEditCommand[] = [{kind: 'setTransform', id: 'crate', position: [2, .3, 0]}, {kind: 'removeMaterial', id: 'paint'}];
const findings: WorldEditFinding[] = editor.validate(bad).findings;
assert.deepEqual(findings.map(finding => [finding.command, finding.path]), [[null, 'document']]);
assert.throws(() => editor.commit(0, bad), /world edit: document: node\.material/);
const bouncy: WorldEditCommand[] = [
  {kind: 'setBody', id: 'ball', body: {mode: 'dynamic', shape: {kind: 'sphere', radius: .2}, restitution: .8}},
  {kind: 'setBody', id: 'pad', body: {mode: 'fixed', shape: {kind: 'box', halfExtents: [.5, .25, .5]}, restitution: .8}},
  {kind: 'setMaterial', material: {id: 'steel', baseColor: '#8899aa'}}, {kind: 'setNodeMaterial', id: 'ball', material: 'steel'},
  {kind: 'removeMaterial', id: 'paint'}];
const preview = editor.preview(bouncy);
assert.equal(preview.ok, true);
assert.equal(preview.changes.length, 5);
assert.deepEqual(editor.snapshot(), source);
assert.equal(editor.commit(0, bouncy).revision, 1);
assert.equal(editor.undo(1), 2);
assert.deepEqual(editor.snapshot(), source);
assert.equal(editor.redo(2), 3);
const edited = editor.snapshot();
validateWorldDocument(edited);

// 2. Build and inspect.
const commandsAt = (world: {tick: number; actor(id: string): {intent(move: [number, number], observedAt: number): TickReceipt['commands'][number]}}) =>
  [world.actor('walker').intent([1, 0], world.tick)];
async function play(document: WorldDocument, ticks: number) {
  const world = await createWorld(document);
  try {
    const inspector = createWorldInspector(world, document, {engineMillis: 1000});
    const captures: (Capture | UnavailableCapture)[] = [inspector.capture({entities: true, contacts: true, resources: true})];
    for (let tick = 0; tick < ticks; tick++) {
      inspector.step(commandsAt(world));
      captures.push(inspector.capture({entities: true, contacts: true}));
    }
    return {journal: world.journal(), final: world.checkpoint(), captures, report: inspector.report()};
  } finally { world.dispose(); }
}
const run = await play(edited, 90);
const start = run.captures[0];
assert.ok(start?.status === 'ok');
assert.deepEqual(start.entities?.map(entity => entity.id), ['pad', 'ball', 'crate', 'walker']);
assert.deepEqual(start.contacts?.pairs, []);
assert.deepEqual(start.contacts?.grounded, ['crate']);
assert.deepEqual(start.resources?.bodies, {fixed: 1, dynamic: 2, kinematic: 0});
assert.equal(run.report.capture.unavailable, 0);
assert.equal(run.report.engine.ticks, 90);
// The ball reaches the pad, and with the edited restitution it leaves it again.
const touching = run.captures.map(capture => capture.status === 'ok' && capture.contacts?.pairs.some(pair => pair[0] === 'ball') === true);
const landed = touching.indexOf(true);
assert.ok(landed > 20 && landed < 40, 'landed at tick ' + landed);
assert.ok(touching.slice(landed).includes(false), 'the ball rebounds off the pad');

// 3. Replay: the journal on a cold world, and the first tick at which another run parts from it.
const cold = await createWorld(edited);
const replayed: TickReceipt[] = [];
for (const row of run.journal) replayed.push(cold.step(row.commands));
assert.equal(firstDivergence(run.journal, replayed), null);
assert.deepEqual(cold.checkpoint(), run.final);
cold.dispose();
const original = await play(source, 90);
assert.equal(firstDivergence(original.journal, run.journal), null, 'the receipts do not see the edit');
// The checkpoint of an edited document has another size from tick 0 on: resources are left out, as cost is.
const parted = firstDivergence(original.captures, run.captures, {ignore: ['cost', 'resources']});
assert.equal(parted?.tick, landed + 1);
assert.match(parted?.path ?? '', /^entities\[1\]\./);

// 4. An authorised test module, then its journal with no module at all.
type Steps = {steps: number};
const herder: ModuleDefinition<Steps> = {api: MODULE_API, id: 'herder', version: 1, requires: ['pose', 'intent:walker'],
  budget: {commands: 1, stateBytes: 64},
  tick({state, view}) {
    const me = view.pose?.('walker')?.position ?? [0, 0, 0], goal = view.pose?.('crate')?.position ?? [0, 0, 0];
    const dx = goal[0] - me[0], dz = goal[2] - me[2], length = Math.hypot(dx, dz) || 1;
    return {state: {steps: (state?.steps ?? 0) + 1}, intents: [{actor: 'walker', move: [dx / length, dz / length]}]};
  }};
const hosted = await createWorld(edited);
const host = createModuleHost(hosted, {grants: {herder: ['pose', 'intent:walker']}});
assert.throws(() => host.register({...herder, requires: ['pose', 'wrench:crate']}), /was not granted/);
host.register(herder);
const watcher = createWorldInspector(hosted, edited, {budget: {bytes: 64}});
for (let tick = 0; tick < 60; tick++) {
  assert.deepEqual(host.step().modules.map(report => report.status), ['ok']);
  // A capture over its budget is reported and changes nothing.
  assert.equal(watcher.capture({entities: true}).status, 'unavailable');
}
assert.deepEqual(host.state('herder')?.state, {steps: 60});
assert.ok((hosted.pose('walker')?.position[0] ?? -9) > -1.5, 'the module walked its actor toward the crate');
const bare = await createWorld(edited);
const again: TickReceipt[] = [];
for (const row of hosted.journal()) again.push(bare.step(row.commands));
assert.equal(firstDivergence(hosted.journal(), again), null);
assert.deepEqual(bare.checkpoint(), hosted.checkpoint());
hosted.dispose();
bare.dispose();

console.log('Tools consumer: edited outside the engine -> world -> inspected -> replayed; divergence found at tick ' + parted?.tick +
  '; module run replayed with no module.');
