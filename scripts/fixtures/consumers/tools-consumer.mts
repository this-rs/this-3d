// The engine's tools from a fresh install, through public entry points only:
// edit a world document outside any engine, build the world, inspect it, ask
// what its solver did, replay its journal, then run a test module, trusted
// and not. No Three, no network.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWorld, validateWorldDocument, type TickReceipt, type WorldContacts, type WorldDocument, type WorldLimb, type WorldProfile, type WorldQueryShape, type WorldSurface, type WorldSweep} from '@this-rs/3d/world';
import {createWorldEditor, type WorldEditCommand, type WorldEditFinding} from '@this-rs/3d/world-editor';
import {createWorldInspector, firstDivergence, type Capture, type UnavailableCapture} from '@this-rs/3d/world-inspect';
import {createModuleHost, createModuleRegistry, MODULE_API, type BoundModule, type LogicDefinition, type ModuleDefinition} from '@this-rs/3d/modules';
import {createSandboxedModuleHost, type SandboxedModule} from '@this-rs/3d/module-sandbox';
import {openNodeCell} from '@this-rs/3d/module-sandbox/node';
import {readHeap, watchWasmMemory} from '@this-rs/3d/world-profile';
import {COMPOSITION_FORMAT, createCompositionLibrary, type CompositionInstance, type CompositionManifest} from '@this-rs/3d/compositions';
import {describeInstances, spawnInstances, type InstanceState} from '@this-rs/3d/entities';
import {createSculpt, type SculptJournal, type SculptOptions, type SculptStroke} from '@this-rs/3d/sculpt';
import {createAssetCatalog} from '@this-rs/3d/assets';

// Before the first world: the memory of the physics is followed from its start.
const memory = watchWasmMemory();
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

// 1. Edit. A refused batch says which command and where; nothing moves until a commit.
const editor = createWorldEditor(source);
const bad: WorldEditCommand[] = [{kind: 'setTransform', id: 'crate', position: [2, .3, 0]}, {kind: 'removeMaterial', id: 'paint'}];
const findings: WorldEditFinding[] = editor.validate(bad).findings;
assert.deepEqual(findings.map(finding => [finding.command, finding.path, finding.place?.path, finding.place?.id]), [[1, 'document', 'scene.nodes[1]', 'ball']]);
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
// An installation with this package alone, no physics and no renderer beside it: the editor works there, a world cannot.
const alone = mkdtempSync(join(tmpdir(), 'this-3d-editor-'));
try {
  mkdirSync(join(alone, 'node_modules', '@this-rs'), {recursive: true});
  symlinkSync(join(import.meta.dirname, 'node_modules', '@this-rs', '3d'), join(alone, 'node_modules', '@this-rs', '3d'), 'junction');
  const there = (code: string) => spawnSync(process.execPath, ['--preserve-symlinks', '--input-type=module', '-e', code], {cwd: alone, encoding: 'utf8'});
  const told = there(`import {createWorldEditor} from '@this-rs/3d/world-editor';
    const editor = createWorldEditor(${JSON.stringify(source)});
    console.log(JSON.stringify([editor.validate(${JSON.stringify(bad)}).findings, editor.commit(0, ${JSON.stringify(bouncy)}).revision]));`);
  assert.equal(told.status, 0, told.stderr);
  assert.deepEqual(JSON.parse(told.stdout), [findings, 1]);
  assert.match(there("import '@this-rs/3d/world';").stderr, /ERR_MODULE_NOT_FOUND.*|Cannot find package '@dimforge/);
} finally { rmSync(alone, {recursive: true, force: true}); }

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
assert.deepEqual(start.contacts?.grounded, ['crate', 'walker']);
assert.deepEqual(start.resources?.bodies, {fixed: 1, dynamic: 2, kinematic: 0});
assert.equal(run.report.capture.unavailable, 0);
assert.equal(run.report.engine.ticks, 90);
// The ball reaches the pad, and with the edited restitution it leaves it again.
const touching = run.captures.map(capture => capture.status === 'ok' && capture.contacts?.pairs.some(pair => pair[0] === 'ball') === true);
const landed = touching.indexOf(true);
assert.ok(landed > 20 && landed < 40, 'landed at tick ' + landed);
assert.ok(touching.slice(landed).includes(false), 'the ball rebounds off the pad');

// What the solver did, how near things are, where the time went: asked for when the world is created.
const watched = await createWorld(edited, {contacts: true, profile: () => performance.now()});
while (watched.tick < 30) watched.step(commandsAt(watched));
const {solved, contacts}: WorldContacts = watched.contacts({of: 'crate'});
const weight = (watched.rigidBodyKinematics('crate')?.mass ?? NaN) * 9.81 / 60;
assert.ok(memory.bytes() > 65536 && memory.bytes() % 65536 === 0 && ((await readHeap())?.bytes ?? 0) > 1e6);
assert.deepEqual([solved, contacts.map(row => [row.a.id, row.b.kind, row.asleep === undefined])], [true, [['crate', 'terrain', true]]]);
assert.ok(Math.abs((contacts[0]?.impulse?.[1] ?? NaN) + weight) < 1e-4, 'the ground carries the crate');
assert.ok(watched.touching({margin: .01}).pairs.some(({a, b, distance}) => a.id === 'crate' && b.id === 'ground' && Math.abs(distance) < .01));
const spent: WorldProfile | null = watched.profile();
assert.ok(spent && Math.abs(spent.admit + spent.actors + spent.solve + spent.settle + spent.sense + spent.report - spent.total) < 1e-9);
while (watched.tick < 90) watched.step(commandsAt(watched));
assert.equal(watched.contacts({of: 'crate'}).contacts[0]?.asleep, true, 'at rest for a while, the crate sleeps');
const unwatched = await createWorld(edited, {snapshot: run.final});
assert.deepEqual(watched.visible(), unwatched.visible(), 'watching changed nothing');
unwatched.dispose();
watched.dispose();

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
// The same rule as a text nobody trusts, in a process of its own: the same journal. A loop in it is ended, not waited for.
const guarded = await createWorld(edited);
const herding: SandboxedModule = {api: MODULE_API, id: 'herder', version: 1, requires: ['pose', 'intent:walker'], budget: {commands: 1, stateBytes: 64, millis: 1000},
  code: `return {async tick({state, view}) {
    const me = (await view.pose('walker')).position, goal = (await view.pose('crate')).position;
    const dx = goal[0] - me[0], dz = goal[2] - me[2], length = Math.hypot(dx, dz) || 1;
    if (state?.steps === 60) for (;;);
    return {state: {steps: (state?.steps ?? 0) + 1}, intents: [{actor: 'walker', move: [dx / length, dz / length]}]};
  }};`};
const cells = createSandboxedModuleHost(guarded, {open: openNodeCell, grants: {herder: ['pose', 'intent:walker']}});
try {
  cells.register(herding);
  for (let tick = 0; tick < 60; tick++) assert.deepEqual((await cells.step()).modules.map(report => report.status), ['ok']);
  assert.equal(firstDivergence(hosted.journal(), guarded.journal()), null);
  assert.deepEqual((await cells.step()).modules.map(report => [report.status, report.reason]), [['fault', 'time budget exceeded: ended after 1000 ms']]);
  assert.deepEqual([guarded.tick, cells.state('herder')?.state], [61, {steps: 60}]);
} finally { cells.close(); guarded.dispose(); }
hosted.dispose();
bare.dispose();

// 5. Two instances of one assembly, the logic of one reused on another prefab, and an instance born whole at a tick.
const scoutPrefab: CompositionManifest = {format: COMPOSITION_FORMAT, id: 'scout', revision: 1,
  parameters: {x: {type: 'number', default: 0, min: -20, max: 20}},
  nodes: [{id: 'body', primitive: {kind: 'sphere', radius: .3}}],
  sockets: [{id: 'head', parent: 'body', position: [0, .45, 0]}],
  actors: [{node: 'body', speed: 2}],
  modules: [{ref: 'goto', version: 1, config: {x: {param: 'x'}}, ports: {self: 'body'}}]};
const mulePrefab: CompositionManifest = {format: COMPOSITION_FORMAT, id: 'mule', revision: 1,
  nodes: [{id: 'hull', primitive: {kind: 'box', width: .8, height: .4, depth: .8}},
    {id: 'load', position: [0, 3, 0], primitive: {kind: 'box', width: .4, height: .4, depth: .4}}],
  bodies: [{node: 'load', mode: 'dynamic', collider: 'exact', activation: 'host'}],
  actors: [{node: 'hull', radius: .5, speed: 3}],
  modules: [{ref: 'goto', version: 1, config: {x: 3}, ports: {self: 'hull'}}]};
const goTo: LogicDefinition<{steps: number}> = {api: MODULE_API, ref: 'goto', version: 1, ports: {self: 'actor'},
  requires: ['pose', 'intent:self'], config: {x: {type: 'number', min: -20, max: 20, default: 0}},
  budget: {commands: 1, stateBytes: 64}, initial: {steps: 0},
  tick({state, view, ports, config}) {
    const me = view.pose!(ports['self']!)!.position, dx = Number(config['x']) - me[0];
    return Math.abs(dx) < .2 ? {state} : {state: {steps: (state?.steps ?? 0) + 1}, intents: [{actor: ports['self']!, move: [Math.sign(dx), 0]}]};
  }};
const prefabs = createCompositionLibrary([scoutPrefab, mulePrefab]);
const flat: WorldDocument = {format: 'this.world/1', scene: {version: '2', nodes: [
  {id: 'floor', position: [0, -.25, 0], primitive: {kind: 'box', width: 40, height: .5, depth: 40}}]},
  simulation: {bodies: [{id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [20, .25, 20]}}]}};
const troupe = prefabs.instantiate(flat, [
  {name: 'ada', composition: {id: 'scout', revision: 1}, placement: [-3, 0, 0], parameters: {x: 2}},
  {name: 'bo', composition: {id: 'scout', revision: 1}, placement: [3, 0, 4], parameters: {x: -2}},
  {name: 'pack', composition: {id: 'mule', revision: 1}, placement: [0, 0, -4]}]);
const cast: CompositionInstance[] = troupe.instances;
assert.deepEqual(cast.map(row => [row.name, row.actors, Object.keys(row.sockets)]),
  [['ada', ['ada.body'], ['head']], ['bo', ['bo.body'], ['head']], ['pack', ['pack.hull'], []]]);
const logics = createModuleRegistry([goTo]);
const everyone = Object.fromEntries(cast.map(row => [row.name, {goto: ['pose', 'intent:self']}]));
assert.throws(() => logics.bind(troupe.document, cast, {grants: {...everyone, bo: {goto: ['pose']}}}), /bo\.goto: requires a capability it was not granted/);
const wired: BoundModule[] = logics.bind(troupe.document, cast, {grants: everyone}).modules;
assert.deepEqual(wired.map(row => [row.module.id, row.ports['self'], row.config['x']]),
  [['ada.goto', 'ada.body', 2], ['bo.goto', 'bo.body', -2], ['pack.goto', 'pack.hull', 3]]);
const stageWorld = await createWorld(troupe.document);
const troupeHost = createModuleHost(stageWorld, {grants: logics.bind(troupe.document, cast, {grants: everyone}).grants});
for (const row of wired) troupeHost.register(row.module, row.initial);
const waiting: InstanceState = describeInstances(troupe.document, cast, stageWorld).find(row => row.name === 'pack')!;
assert.equal(waiting.state, 'partial');
// A birth batch whose last command is refused changes nothing; accepted, the load is born with the rest of the tick.
const births = spawnInstances(troupe.document, cast, ['pack'], stageWorld.tick);
const untouched = stageWorld.checkpoint();
assert.throws(() => troupeHost.step([], {spawns: [...births, {body: 'floor', atTick: stageWorld.tick}]}));
assert.deepEqual(stageWorld.checkpoint(), untouched);
troupeHost.step([], {spawns: births});
for (let tick = 0; tick < 200; tick++) troupeHost.step();
assert.equal(describeInstances(troupe.document, cast, stageWorld).find(row => row.name === 'pack')!.state, 'whole');
assert.ok(Math.abs(stageWorld.pose('ada.body')!.position[0] - 2) < .25 && Math.abs(stageWorld.pose('bo.body')!.position[0] + 2) < .25);
assert.ok(Math.abs(stageWorld.pose('pack.hull')!.position[0] - 3) < .25, 'the same logic drove another prefab');
const walked = (id: string) => (troupeHost.state(id)!.state as {steps: number}).steps;
assert.ok(walked('ada.goto') > 100 && walked('pack.goto') < walked('ada.goto'), 'each instance kept its own state');
const quiet = await createWorld(troupe.document);
for (const row of stageWorld.journal()) assert.deepEqual(quiet.step(row.commands, {spawns: row.spawns}), row);
assert.deepEqual(quiet.checkpoint(), stageWorld.checkpoint());
stageWorld.dispose();
quiet.dispose();

// A surface declared by the editor and shared by two bodies, an actor with a head, and questions about them with any
// volume: standing, on its way, turning, every hit, one layer.
const dune: WorldSurface = {id: 'dune', kind: 'heights', cells: [2, 2], size: [4, 4], heights: [0, 0, 0, .5, .5, .5, 1, 1, 1]};
const head: WorldLimb = {id: 'head', shape: {kind: 'sphere', radius: .15}, position: [0, .7, 0]};
const land = createWorldEditor({format: 'this.world/1', scene: {version: '2', nodes: [
  {id: 'east', position: [6, 1, 0], primitive: cube(1)}, {id: 'west', position: [-6, 1, 0], primitive: cube(1)}, {id: 'guard', position: [0, 0, 5], primitive: {kind: 'sphere', radius: .35}}]},
  simulation: {actors: [{id: 'guard', halfHeight: .4, limbs: [head]}], bodies: []}});
land.commit(0, [{kind: 'setSurface', surface: dune},
  {kind: 'setBody', id: 'east', body: {mode: 'fixed', shape: {kind: 'surface', surface: 'dune'}}},
  {kind: 'setBody', id: 'west', body: {mode: 'fixed', shape: {kind: 'surface', surface: 'dune'}, collisionGroups: [2, 2]}}]);
const country = await createWorld(land.snapshot());
const octahedron: WorldQueryShape = {kind: 'convexHull', points: [[.2, 0, 0], [-.2, 0, 0], [0, .2, 0], [0, -.2, 0], [0, 0, .2], [0, 0, -.2]]};
assert.deepEqual(country.overlap({shape: octahedron, center: [6, 1.5, 0]}).hits.map(hit => hit.id), ['east']);
const fall: WorldSweep = {shape: octahedron, center: [-6, 4, 0], direction: [0, -1, 0], maxDistance: 5};
assert.equal(country.sweep(fall)?.id, 'west');
assert.equal(country.sweep({...fall, collisionGroups: [1, 1]}), undefined);
const bar = country.sweep({shape: {kind: 'capsule', radius: .05, halfHeight: 1}, center: [6, 2, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], turn: [0, 0, 1.5]});
assert.ok(bar && bar.distance === 0 && bar.share > 0 && bar.share < 1 && bar.point, 'a bar turns until its end is on the slope');
const down = country.sweepAll({shape: {kind: 'sphere', radius: .05}, center: [0, 3, 5], direction: [0, -1, 0], maxDistance: 4, targets: ['actors', 'limbs', 'terrain'], maxHits: 2});
assert.deepEqual([down.hits.map(hit => hit.kind === 'limb' ? hit.limb : hit.id), down.truncated], [['head', 'guard'], true]);
country.dispose();

// A figure that strokes change, whatever runs its editor: this one lifts what it is asked to. Cooked, it is an asset.
const lifts: SculptOptions['edit'] = request => {
  const {mesh, operation: {ops}} = JSON.parse(request) as {mesh: {positions: number[][]}; operation: {ops: SculptStroke[]}};
  const positions = mesh.positions.map(([x = 0, y = 0, z = 0]) => [x, ops.reduce((height, {strength}) => height + (x === 0 && z === 0 ? Number(strength) : 0), y), z]);
  return JSON.stringify({mesh: {...mesh, positions}, journal: [], stats: {}});
};
const tent = {positions: [[-1, 0, -1], [1, 0, -1], [0, 0, 1], [0, .5, 0]], faces: [{vertices: [1, 0, 3]}, {vertices: [2, 1, 3]}, {vertices: [0, 2, 3]}]} satisfies {positions: [number, number, number][]; faces: {vertices: [number, number, number]}[]};
const figure = await createSculpt({mesh: tent}, {edit: lifts, levels: [0]}), lift: SculptStroke = {op: 'sculpt', brush: 'inflate', center: [0, .5, 0], radius: .2, strength: .25};
const [plain] = await figure.cook();
await figure.stroke(lift);
const journal: SculptJournal = figure.journal(), [raised] = await figure.cook(), [remade] = await (await createSculpt({mesh: tent}, {edit: lifts, levels: [0], journal})).cook();
assert.deepEqual([figure.document().positions[3], await figure.undo(), (await figure.cook())[0]?.sha256, remade?.sha256], [[0, .75, 0], lift, plain?.sha256, raised?.sha256]);
assert.ok(raised && raised.sha256 !== plain?.sha256);
assert.equal((await createAssetCatalog([{id: 'tent', ...raised, license: 'CC0-1.0', provenance: 'tools consumer'}])).metadata('tent')?.triangles, 3);

console.log('Tools consumer: edited with no engine installed -> world -> inspected, contacts and time told -> replayed; divergence found at tick ' + parted?.tick +
  '; the same module trusted and in a cell; module run replayed with no module; two instances of one prefab and a shared logic; surfaces, limbs and any volume asked about; a figure stroked, taken back and made again from its journal, from the installed package.');
