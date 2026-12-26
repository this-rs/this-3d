// What comes from outside, a file or a network, and is not what it should be: each kind of document that the engine takes, with
// one thing in it lost, turned into another or out of all proportion, a few hundred times. It is taken, or it is refused by
// somebody who looked. Nobody stumbles over it, waits for it, or changes it, and what comes next is as good as before.
//
//   HOSTILE=5000 node --test test/malformed-input.test.mjs     as many of each
import test from 'node:test';
import {deepEqual, equal, ok, rejects} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {exportWorldJournal, replayWorldJournal} from '@this-rs/3d';
import {createAssetCatalog, inspectLocalGlb} from '@this-rs/3d/assets';
import {decodeTile} from '@this-rs/3d/cell-tiles';
import {validateCinematic} from '@this-rs/3d/cinematic';
import {createCompositionLibrary} from '@this-rs/3d/compositions';
import {createCoupledWorld} from '@this-rs/3d/coupled-world';
import {createFilm} from '@this-rs/3d/film';
import {createFreeSurface} from '@this-rs/3d/free-surface';
import {expandGlb} from '@this-rs/3d/glb-expand';
import {importGlb} from '@this-rs/3d/glb-import';
import {cookFigureGlb, openFigure} from '@this-rs/3d/figure-asset';
import {createGranularLayer} from '@this-rs/3d/granular';
import {createInputActionSampler} from '@this-rs/3d/input-actions';
import {replayTrial, runTrial} from '@this-rs/3d/lab';
import {cookLevelPack} from '@this-rs/3d/level-pack';
import {loadPackedLevel} from '@this-rs/3d/level-pack/load';
import {applyStackRequest, cookStaticMeshGlb} from '@this-rs/3d/mesh-authoring';
import {createStory} from '@this-rs/3d/narrative';
import {buildNavmesh} from '@this-rs/3d/navmesh';
import {createPorousMedium} from '@this-rs/3d/porous-medium';
import {admitPoseGraph, decodeGraphState, encodeGraphState, initialGraphState, poseOf} from '@this-rs/3d/pose-graph';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {createSculpt} from '@this-rs/3d/sculpt';
import {decodeMessage, encodeMessage} from '@this-rs/3d/session';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';
import {sampleSpatialAudio} from '@this-rs/3d/spatial-audio';
import {createSoftGround} from '@this-rs/3d/soft-ground';
import {createSpringLattice, ropeLattice} from '@this-rs/3d/spring-lattice';
import {createThinFilm2D} from '@this-rs/3d/thin-film';
import {projectAnchors} from '@this-rs/3d/ui-anchors';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';
import {createWorldEditor} from '@this-rs/3d/world-editor';
import {cinematic, scene as stage} from '../examples/cinematic-sequencer/opening.js';
import {ASSET, document as oneScene, fixture} from '../examples/one-scene/scene.mjs';
import {CLIPS, RIG, tubeOf} from '../support/bent-tube.mjs';
import {SAND, document as sandbox} from '../examples/sandbox/scene.mjs';
import {experiment} from '../examples/world-ablation.mjs';
import {tileFile} from '../support/country-fixture.mjs';
import {deepDocuments, hostileBytes, hostileDocuments, stumbled} from '../support/hostile.mjs';
import {levelPackFixture} from '../support/level-pack-fixture.mjs';
import {ferry} from '../support/story-fixture.mjs';
import {packedBytes} from './fixtures/packed-glb.mjs';
import {leafAsset} from './fixtures/rig-glb.mjs';

const MANY = Number(process.env.HOSTILE ?? 160), read = path => readFileSync(new URL(path, import.meta.url));
const bust = Uint8Array.from(read('../examples/one-scene/bust.glb')), catalog = await createAssetCatalog([{...ASSET, bytes: bust}]);
// Built from Rust, as CI does before it runs the tests (`bash wasm/build.sh --field`).
const field = new URL('../build/field.wasm', import.meta.url), wasm = existsSync(field) ? readFileSync(field) : null;
const pictures = JSON.parse(read('../../crates/optics/tests/fixtures/same-picture-scenes.json')).frames.filter(({scene}) => scene.nodes.every(({asset}) => asset === undefined)).map(({scene}) => scene);
const record = (id, bytes) => ({id, bytes: Uint8Array.from(bytes), sha256: createHash('sha256').update(bytes).digest('hex'), license: 'CC0-1.0', provenance: 'drawn for this test'});
/** A world that was run for a second, a batch taken in it: what it leaves to be taken up again. */
async function lived() {
  const world = await createWorld(oneScene(), {assetCatalog: catalog}), {spawns, despawns} = fixture(), due = list => list.filter(({atTick}) => atTick === world.tick);
  try { while (world.tick < 60) world.step([world.actor('l-walker').intent([1, 0], world.tick)], {spawns: due(spawns), despawns: due(despawns)}); return {snapshot: world.checkpoint(), visible: world.visible(), journal: exportWorldJournal(world)}; } finally { world.dispose(); }
}
const {snapshot, visible, journal} = await lived(), packed = levelPackFixture(), pack = await cookLevelPack(packed.levels, {assetCatalog: await createAssetCatalog(packed.assets)});
const turn = angle => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], graph = {format: 'this.pose-graph/1', rig: {bones: [{name: 'hips', rest: {position: [0, .9, 0]}}, {name: 'thigh', parent: 'hips'}]},
  clips: {idle: {length: 1, loop: false, keys: [{tick: 0, pose: {thigh: {rotation: turn(0)}}}]}, walk: {length: 4, loop: true, keys: [0, 2, 4].map(tick => ({tick, pose: {thigh: {rotation: turn(tick === 2 ? -.5 : .5)}}}))}},
  parameters: {speed: {default: 0, min: 0, max: 8}}, states: {idle: {clip: 'idle'}, walk: {clip: 'walk'}}, initial: 'idle', transitions: [{from: 'idle', to: 'walk', ticks: 10, when: [{parameter: 'speed', above: .5}]}]}, admitted = admitPoseGraph(graph);
const wheel = {format: 'this.composition/1', id: 'wheel', revision: 1, parameters: {radius: {type: 'number', default: .3, min: .1, max: 1}}, nodes: [{id: 'tyre', primitive: {kind: 'sphere', radius: {param: 'radius'}}}], bodies: [{node: 'tyre', mode: 'fixed', collider: 'exact'}]};
const cart = {format: 'this.composition/1', id: 'cart', revision: 3, parameters: {length: {type: 'number', default: 2, min: 1, max: 4}, paint: {type: 'color', default: '#335577'}, load: {type: 'choice', default: 'empty', values: ['empty', 'full']}}, materials: [{id: 'body', baseColor: {param: 'paint'}}],
  nodes: [{id: 'deck', material: 'body', position: [0, 1, 0], primitive: {kind: 'box', width: {param: 'length'}, height: .2, depth: 1}}, {id: 'flag', parent: 'deck', position: [0, .6, 0], primitive: {kind: 'quad', width: .3, height: .2}}], bodies: [{node: 'deck', mode: 'fixed', collider: 'exact', friction: .8}],
  uses: [{name: 'front', composition: {id: 'wheel', revision: 1}, placement: [.8, .3, 0], parameters: {radius: .4}}]};
const water = {density: 1000, viscosity: 1e-3}, message = {k: 'rcpt', run: 'run-1', receipt: {tick: 3, commands: [{actor: 'alpha', observedAt: 2, move: [1, 0]}], events: [], despawned: []}}, told = bytes => { const {ok: held, reason} = decodeMessage(bytes); if (!held) throw new TypeError(reason); };
const ticked = async (made, steps = 2) => { const world = await made; try { for (let k = 0; k < steps; k++) world.step([]); } finally { world.dispose(); } };
// A tube that bends, and an editor that gives back what it is told: what is asked of the real one is looked at by the real one.
const tube = {mesh: tubeOf(2, 4), creases: [[0, 1]]}, still = {mesh: {positions: tube.mesh.positions, faces: tube.mesh.faces}, creases: tube.creases};
const making = {rig: RIG, clips: {bend: {length: 60, loop: true, keys: [0, 20, 40].map(tick => CLIPS.bend.keys[tick])}}, name: 'tube', materials: [{name: 'skin'}, {name: 'cloth', pbrMetallicRoughness: {metallicFactor: 0}}]};
const figure = openFigure(cookFigureGlb(tube, making).bytes), edit = async request => { const {mesh, operation: {ops}} = JSON.parse(request); return JSON.stringify({mesh, journal: ops.map(({op}) => op), stats: {}}); };
const stroke = {op: 'sculpt', brush: 'grab', center: [0, 0, .1], radius: .1, direction: [0, 0, .05]}, sculpted = await createSculpt(still, {edit, levels: [0]});
await sculpted.stroke(stroke); await sculpted.stroke({...stroke, center: [.1, 0, 0]});
const box = await createWorld(sandbox(), {journalLimit: 0}), sand = {nx: 6, nz: 5, dx: .1, depth: Array(30).fill(.05), friction: .6, pull: [.1, 0], open: ['+x']}, trial = await runTrial({...experiment, seed: 1}, {capture: true});

/** What is taken, by what it is: a sample that is good, and who takes it. `share`: of as many as of the others. */
const DOCUMENTS = {
  'a scene': {sample: oneScene().scene, take: scene => validateSceneV2(scene, {assetCatalog: catalog})},
  'a world': {sample: oneScene(), take: source => validateWorldDocument(source, {assetCatalog: catalog})},
  'a world that is run': {sample: oneScene(), share: .5, take: source => ticked(createWorld(source, {assetCatalog: catalog}))},
  'a checkpoint': {sample: snapshot, take: saved => ticked(createWorld(oneScene(), {assetCatalog: catalog, snapshot: saved}))},
  'what a world lets be seen': {sample: visible, take: state => ticked(createWorld(oneScene(), {assetCatalog: catalog, visible: state}))},
  'a journal': {sample: journal, share: .25, take: async written => { const {world} = await replayWorldJournal(oneScene(), written, {assetCatalog: catalog}); world?.dispose(); }},
  'a batch of edits': {sample: [{kind: 'setBody', id: 'e-ball', body: {mode: 'dynamic', shape: {kind: 'sphere', radius: .22}, restitution: .8}}, {kind: 'setTransform', id: 'j-bead', position: [0, 2, 0]}],
    take: batch => { const {ok: held, findings: [first]} = createWorldEditor(oneScene(), {assetCatalog: catalog}).validate(batch); if (!held) throw new TypeError(first.message); }},
  'the records of a catalogue': {sample: [{...record('door', bust), collider: {kind: 'box', halfExtents: [1, 1, 1]}, lod: {levels: [{asset: 'door.far', from: 9}]}}, record('door.far', leafAsset(1).bytes)], take: records => createAssetCatalog(records)},
  'compositions': {sample: [wheel, cart], take: manifests => createCompositionLibrary(manifests)},
  'a cinematic': {sample: cinematic, take: source => validateCinematic(source, {scene: stage})},
  'a graph of poses': {sample: graph, take: source => { const made = admitPoseGraph(source); poseOf(made, initialGraphState(made), {}); }},
  'a story': {sample: ferry, take: createStory},
  'a rope': {sample: ropeLattice({dt: .01, segments: 6, from: [0, 1, 0], spacing: .1, mass: .1, stiffness: 400}), take: source => { const rope = createSpringLattice(source); rope.step(); }},
  'two worlds that are coupled': {sample: JSON.parse(read('../examples/vivarium/scenario.json')), share: .25, needs: wasm, take: async source => { const world = await createCoupledWorld(source, {wasm}); world.dispose?.(); }},
  'a film of water': {sample: {format: 'this.film/1', nx: 8, ny: 8, length: .8, width: .8, slope: 0, viscosity: 1e-4, thickness: 1e-3}, take: source => createFilm(source).advance(.01)},
  'a thin film': {sample: {nx: 8, ny: 5, length: 1, width: .2, slope: .3, viscosity: 1e-4, thickness: 1e-3, inflow: 2e-6, outlet: {from: 0, to: .2}}, take: source => createThinFilm2D(source).advance(.1)},
  'a lake': {sample: {nx: 6, nz: 5, dx: 1, dz: 1, depth: Array(30).fill(1)}, take: source => createShallowWater2D(source).advance(1 / 60)},
  'a soaked cloth': {sample: {format: 'this.porous-medium/1', nx: 2, ny: 2, dx: .01, dy: .01, thickness: .02, layers: 4, porosity: .4, permeability: 2e-12, viscosity: 1e-3, closure: {kind: 'gardner', suction: 1000}, saturation: .5}, take: source => createPorousMedium(source).advance(.1)},
  'sand': {sample: sand, take: source => createGranularLayer(source).advance(1 / 60)},
  'sand under a world': {sample: SAND(12), take: source => createSoftGround(box, source)},
  'a tank': {sample: {format: 'this.free-surface/1', nx: 6, ny: 6, nz: 1, cell: .1, liquid: water, solids: [{from: [2, 0, 0], to: [4, 2, 1]}]}, take: source => createFreeSurface(source).advance(.01)},
  'bindings': {sample: [{kind: 'keyboard', control: 'Space', action: 'jump'}, {kind: 'gamepad', control: 'South', action: 'jump'}], take: createInputActionSampler},
  'what a device sends': {sample: [{type: 'digital', kind: 'keyboard', device: 'main', control: 'Space', down: true, epoch: 0}, {type: 'focus', focused: true}], take: events => createInputActionSampler([{kind: 'keyboard', control: 'Space', action: 'jump'}]).sample(1, events)},
  'sounds': {sample: [{id: 'tone', position: [0, 0, -4], gain: .8, referenceDistance: 2, maxDistance: 10}], take: sources => sampleSpatialAudio({position: [0, 0, 0], forward: [0, 0, -1], up: [0, 1, 0]}, sources)},
  'letters over a scene': {sample: [{id: 'a', position: [0, 0, 0], label: 'A gate', role: 'button'}, {id: 'b', position: [1, 0, 0], label: 'Another'}], take: anchors => projectAnchors(anchors, {viewProjection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, 5, 6], rect: {left: 0, top: 0, width: 800, height: 600}})},
  'a figure to make': {sample: {body: tube, options: making}, take: ({body, options}) => cookFigureGlb(body, options)},
  'the surface of a figure': {sample: figure.bodies[0], take: surface => figure.with({tube: surface})},
  'a mesh to cook': {sample: still, take: ({mesh, creases}) => cookStaticMeshGlb(mesh, {creases})},
  'a mesh to sculpt': {sample: still, take: async source => (await createSculpt(source, {edit, levels: [0]})).cook()},
  'the strokes of a sculptor': {sample: sculpted.journal(), take: kept => createSculpt(still, {edit, levels: [0], journal: kept})},
  'a stack of operations': {sample: [{op: 'subdivide', scheme: 'loop', levels: 1}, stroke], take: ops => applyStackRequest(ops, {mesh: still.mesh})},
  'a trial that was kept': {sample: trial, share: .5, take: kept => replayTrial(experiment.source, kept)},
  'where one may walk': {sample: {agent: {radius: .25, halfHeight: .2}, maxStep: .2, maxSlope: .7}, take: options => buildNavmesh(oneScene(), options)},
};
const BYTES = {
  'a tile of ground': {sample: tileFile([0, 0], 1), take: decodeTile},
  'a model': {sample: bust, take: bytes => inspectLocalGlb(bytes)},
  'a model that moves': {sample: Uint8Array.from(leafAsset(3, false, true).bytes), take: bytes => inspectLocalGlb(bytes)},
  'a model to import': {sample: Uint8Array.from(leafAsset(3).bytes), take: bytes => importGlb(bytes)},
  'a model that was packed': {sample: Uint8Array.from(packedBytes('wave-cc')), take: bytes => expandGlb(bytes)},
  'a figure to take apart': {sample: figure.with({}).bytes, take: bytes => openFigure(bytes).with({})},
  'a pack of levels': {sample: new TextEncoder().encode(pack), take: bytes => loadPackedLevel(new TextDecoder().decode(bytes), packed.levels[0].id)},
  'the state of a graph': {sample: new TextEncoder().encode(encodeGraphState(admitted, initialGraphState(admitted))), take: bytes => decodeGraphState(admitted, new TextDecoder().decode(bytes))},
  'a message': {sample: encodeMessage(message), take: told},
  'a short message': {sample: encodeMessage(message, {codec: 'compact'}), take: told},
};

/** Has `take` meet each of them, and says how many it took. */
async function meet(name, take, cases, whole) {
  const count = {taken: 0, refused: 0}, astray = [];
  for (const {said, given} of cases) {
    const before = whole(given), since = performance.now();
    try { await take(given); count.taken++; } catch (error) { count.refused++; if (stumbled(error)) astray.push(`${said}: ${error?.stack?.split('\n').slice(0, 3).join(' ') ?? error}`); }
    const long = performance.now() - since;
    if (long > 3000) astray.push(`${said}: ${long.toFixed(0)} ms`);
    if (before !== undefined && whole(given) !== before) astray.push(said + ': it was changed');
  }
  equal(astray.length, 0, `${name}, ${astray.length} of ${count.taken + count.refused}:\n  ${astray.slice(0, 12).join('\n  ')}`);
  return count;
}
// A document as text, whatever is in it: enough to see that nobody wrote into it.
const text = document => { try { return JSON.stringify(document, (_, value) => typeof value === 'bigint' || typeof value === 'function' ? String(value) : ArrayBuffer.isView(value) ? `${value.length} of ${value[0]}` : value === undefined ? 'nothing' : Object.is(value, -0) ? '-0' : typeof value === 'number' && !Number.isFinite(value) ? String(value) : value); } catch { return undefined; } };

for (const [name, {sample, take, share = 1, needs = true}] of Object.entries(DOCUMENTS)) test(`${name}: taken as it is, and refused by somebody who looked when it is not`, {skip: !needs && 'not built'}, async t => {
  await take(structuredClone(sample));
  const {taken, refused} = await meet(name, take, Array.from(hostileDocuments(sample, Math.ceil(share * MANY), 11), ({document, said}) => ({given: document, said})), text);
  t.diagnostic(`${name}: ${taken} taken, ${refused} refused`);
  ok(refused > taken / 4, 'most of what was changed is not what it was');
  // What runs the code out of its stack is looked for in every kind, and not only where the seed has it.
  await meet(name, take, Array.from(deepDocuments(sample, 12), ({document, said}) => ({given: document, said})), () => undefined);
  await take(structuredClone(sample));
});
for (const [name, {sample, take}] of Object.entries(BYTES)) test(`${name}, in bytes: taken as it is, and refused by somebody who looked when it is not`, async t => {
  await take(Uint8Array.from(sample));
  const {taken, refused} = await meet(name, take, Array.from(hostileBytes(sample, 2 * MANY, 12), ({bytes, said}) => ({given: bytes, said})), bytes => createHash('sha256').update(bytes).digest('hex'));
  t.diagnostic(`${name}: ${taken} taken, ${refused} refused`);
  ok(refused > 0); await take(Uint8Array.from(sample));
});
test('a checkpoint that was damaged on its way is refused whole, whatever was damaged, and nobody beside it notices', async () => {
  const take = saved => createWorld(oneScene(), {assetCatalog: catalog, snapshot: saved}), beside = await createWorld(oneScene(), {assetCatalog: catalog}), alone = await createWorld(oneScene(), {assetCatalog: catalog});
  const after = async saved => { const world = await take(saved); try { for (let k = 0; k < 20; k++) world.step([]); return world.checkpoint(); } finally { world.dispose(); } }, wanted = await after(snapshot);
  // The bytes of the backend, of which it would take two damaged ones in three for good: another world, and nobody told.
  let damaged = 0;
  for (const {bytes, said} of hostileBytes(snapshot.physics.bytes, 2 * MANY, 21)) {
    if (Buffer.compare(bytes, snapshot.physics.bytes) === 0) continue;
    await rejects(take({...snapshot, physics: {...snapshot.physics, bytes}}), /Damaged physics checkpoint/, said); damaged++;
    beside.step([]); alone.step([]);
  }
  ok(damaged > MANY); deepEqual(beside.checkpoint(), alone.checkpoint()); beside.dispose(); alone.dispose();
  // What binds them to the world: the last bit of a number, a name, a row; and the seal itself.
  const {physics} = snapshot, last = value => { const view = new Float64Array([value]), bits = new BigUint64Array(view.buffer); bits[0] ^= 1n; return view[0]; }, props = change => ({props: physics.props.map((row, k) => k === 4 ? {...row, ...change(row)} : row)});
  for (const change of [props(({radius}) => ({radius: last(radius)})), props(({key}) => ({key: key + 'x'})), props(() => ({body: physics.props[5].body})), props(() => ({body: undefined})), {props: physics.props.slice(1)}, {tick: 61}, {floor: physics.pets[0].collider}, {origin: [0, 0, 1]}, {seal: undefined}, {seal: physics.seal.toUpperCase()}])
    await rejects(take({...snapshot, physics: {...physics, ...change}}), /(?:Damaged|Invalid) physics checkpoint/, JSON.stringify(change).slice(0, 80));
  // As a host stores it: as text, its bytes as numbers, its names in another order. It is the same.
  const other = value => Array.isArray(value) ? value.map(other) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().reverse().map(key => [key, other(value[key])])) : value;
  const written = JSON.stringify(other({...snapshot, physics: {...physics, bytes: [...physics.bytes]}})), back = JSON.parse(written);
  deepEqual(await after({...back, physics: {...back.physics, bytes: Uint8Array.from(back.physics.bytes)}}), wanted);
});
test('every scene that is held to the tracer, a few times over', async () => {
  for (const [k, scene] of pictures.entries()) await meet('scene ' + k, validateSceneV2, Array.from(hostileDocuments(scene, Math.ceil(MANY / 16), 100 + k), ({document, said}) => ({given: document, said})), text);
});
test('the witness sees who does not look', async () => {
  const careless = document => { if (document.nodes.map(({id}) => id.trim()).length > 1e6) throw new RangeError('too many'); }, cases = Array.from(hostileDocuments(oneScene().scene, 200, 3), ({document, said}) => ({given: document, said}));
  let seen = ''; try { await meet('careless', careless, cases, text); } catch (error) { seen = error.message; }
  ok(/careless, \d+ of \d+:/.test(seen) && /Cannot read|is not a function/.test(seen), seen.slice(0, 200));
  deepEqual([stumbled(new TypeError('node.id: expected a name')), stumbled(new TypeError("Cannot read properties of undefined (reading 'id')")), stumbled('text')], [false, true, true]);
});
