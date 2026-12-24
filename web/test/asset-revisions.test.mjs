import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Box3, Vector3} from 'three';
import {createAssetRevisions} from '@this-rs/3d/asset-revisions';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {cookStaticMeshGlb} from '@this-rs/3d/mesh-authoring';
import {buildSceneV2, buildSceneV2WithAssets, prepareSceneAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';
import {loadAssetGlb} from '../src/asset-three.js';
import {makeBanner} from '../examples/asset-witness/banner.mjs';

// A 1 m × 1 m plate of n × n cells in the XY plane; `relief` raises a smooth
// bump along +Z, so an edited revision has a new silhouette, not only more triangles.
function plate(cells, relief = 0) {
  const positions = [], faces = [], at = (i, j) => j * (cells + 1) + i;
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) {
    const x = i / cells - .5, y = j / cells - .5;
    positions.push([x, y, relief * Math.max(0, 1 - 4 * (x * x + y * y)) ** 2]);
  }
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    faces.push({vertices: [at(i, j), at(i + 1, j), at(i + 1, j + 1)]}, {vertices: [at(i, j), at(i + 1, j + 1), at(i, j + 1)]});
  }
  return cookStaticMeshGlb({positions, faces});
}
const record = (id, bytes) => ({id, bytes, sha256: createHash('sha256').update(bytes).digest('hex'),
  license: 'CC0-1.0', provenance: 'Original synthetic plate'});
const catalogOf = (statue, marker = plate(1)) => createAssetCatalog([record('statue', statue), record('marker', marker)]);
const FLAT = plate(4), SCULPTED = plate(16, .4), TALLER = plate(8, .7);

const scene = {version: '2', nodes: [
  {id: 'floor', position: [0, -.1, 0], primitive: {kind: 'box', width: 8, height: .2, depth: 8}},
  {id: 'statue-a', position: [0, 2, 0], asset: 'statue'},
  {id: 'statue-b', position: [3, 0, 0], asset: 'statue', castsShadow: true},
  {id: 'marker', position: [-3, 0, 0], asset: 'marker'},
  {id: 'ball', position: [1.5, 4, 0], primitive: {kind: 'sphere', radius: .25}},
]};
// The statue's collider is a declared proxy; no revision of the mesh is its source.
const document = {format: 'this.world/1', scene, simulation: {bodies: [
  {id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [4, .1, 4]}},
  {id: 'statue-a', mode: 'dynamic', shape: {kind: 'box', halfExtents: [.5, .5, .1]}},
  {id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius: .25}},
]}};

async function mount(t, catalog, options = {}) {
  const built = await buildSceneV2WithAssets(scene, {assetCatalog: catalog});
  const decodes = [], released = new Set();
  const watch = root => {
    root.traverse(object => object.geometry?.addEventListener('dispose', () => released.add(root)));
    return root;
  };
  for (const {root} of built.assets.values()) watch(root);
  const load = async (source, id) => {
    decodes.push(id);
    if (options.failAt === decodes.length) throw new Error('decoder stopped');
    const result = await loadAssetGlb(source, id);
    watch(result.scene);
    return result;
  };
  const view = createAssetRevisions(built, scene, {assetCatalog: catalog, load, budget: options.budget});
  t.after(() => { view.dispose(); built.dispose(); });
  return {built, view, decodes, released};
}
function shape(built, node) {
  const meshes = [];
  built.objects.get(node).traverse(object => { if (object.isMesh) meshes.push(object); });
  const box = new Box3();
  for (const mesh of meshes) { mesh.geometry.computeBoundingBox(); box.union(mesh.geometry.boundingBox); }
  return {triangles: meshes.reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0),
    top: Math.fround(box.max.z), shadows: meshes.every(mesh => mesh.castShadow)};
}
const sha = async (catalog, id) => catalog.metadata(id).sha256;
// Identity of Three objects, node by node. Never hand an object graph to deepEqual:
// on a mismatch it would try to print the whole scene.
const sameRoots = (built, expected, message) => {
  for (const [node, root] of Object.entries(expected)) ok(built.assets.get(node).root === root, message + ': ' + node);
};

test('an edited revision replaces every instance between two ticks, the world does not notice, and undo restores the kept roots', async t => {
  const first = await catalogOf(FLAT), second = await catalogOf(SCULPTED);
  const {built, view, decodes, released} = await mount(t, first);
  const world = await createWorld(document, {assetCatalog: first});
  const control = await createWorld(document, {assetCatalog: first});
  t.after(() => { world.dispose(); control.dispose(); });
  const follow = () => {
    const pose = world.pose('statue-a'), visual = built.objects.get('statue-a');
    visual.position.fromArray(pose.position);
    visual.quaternion.fromArray(pose.rotation);
  };
  const advance = ticks => { for (let i = 0; i < ticks; i++) { world.step(); control.step(); follow(); } };
  const roots = () => Object.fromEntries([...built.assets].map(([node, asset]) => [node, asset.root]));
  const original = roots(), groups = new Map(built.objects);
  advance(30);
  deepEqual(shape(built, 'statue-a'), {triangles: 32, top: 0, shadows: false});

  // Decoding runs while the world keeps stepping; nothing is visible yet.
  const pending = view.stage(second);
  advance(5);
  const preview = await pending;
  const from = await sha(first, 'statue'), to = await sha(second, 'statue');
  deepEqual(preview, {changes: [{asset: 'statue', from, to, nodes: ['statue-a', 'statue-b'],
    triangles: 2 * 512, vertices: 2 * second.metadata('statue').vertices}], unchanged: ['marker'],
    cost: {triangles: 1024, vertices: 2 * second.metadata('statue').vertices}});
  deepEqual(decodes, ['statue', 'statue']);
  sameRoots(built, original, 'nothing mounted while staged');
  equal(shape(built, 'statue-b').triangles, 32);

  // The swap itself: same tick, same checkpoint, same scene objects.
  const tick = world.tick, before = world.checkpoint();
  equal(tick, 35);
  deepEqual(view.commit(tick), {tick, kind: 'commit', changes: [{asset: 'statue', from, to, nodes: ['statue-a', 'statue-b']}]});
  equal(world.tick, tick);
  deepEqual(world.checkpoint(), before);
  for (const node of ['statue-a', 'statue-b']) {
    const seen = shape(built, node);
    equal(seen.triangles, 512, node);
    equal(seen.top, Math.fround(.4), node);
    ok(built.objects.get(node) === groups.get(node), 'the node object is kept');
    ok(built.assets.get(node).root !== original[node]);
    ok(built.assets.get(node).root.parent === built.objects.get(node));
    ok(original[node].parent === null);
  }
  ok(shape(built, 'statue-b').shadows && !shape(built, 'statue-a').shadows, 'authored shadow flags follow the node');
  ok(built.assets.get('marker').root === original.marker);
  // The falling instance keeps the pose the world gave it; the new root sits under it.
  const pose = world.pose('statue-a');
  ok(pose.position[1] < 2);
  built.objects.get('statue-a').updateMatrixWorld(true);
  const where = built.assets.get('statue-a').root.getWorldPosition(new Vector3()).toArray();
  deepEqual(where.map(Math.fround), pose.position.map(Math.fround));
  deepEqual(view.current(), [{asset: 'statue', sha256: to, nodes: ['statue-a', 'statue-b']},
    {asset: 'marker', sha256: await sha(first, 'marker'), nodes: ['marker']}]);
  equal(released.size, 0, 'the replaced roots are kept for the undo');

  // The replaced world and the control that never saw a revision stay identical.
  advance(25);
  deepEqual(world.journal(), control.journal());
  deepEqual(world.checkpoint(), control.checkpoint());
  // The collider is still the declared proxy: a ray along -Z meets its face
  // 0.1 m in front of the body, not the 0.4 m relief of the mounted revision.
  const settled = world.pose('statue-a').position;
  const ray = {origin: [settled[0], settled[1], settled[2] + 3], direction: [0, 0, -1], maxDistance: 10};
  const hit = world.raycast(ray);
  deepEqual(hit, control.raycast(ray));
  equal(hit.id, 'statue-a');
  ok(Math.abs(hit.distance - 2.9) < 1e-3, 'distance ' + hit.distance);

  const undone = view.undo(world.tick);
  deepEqual(undone, {tick: 60, kind: 'undo', changes: [{asset: 'statue', from: to, to: from, nodes: ['statue-a', 'statue-b']}]});
  sameRoots(built, original, 'the very roots mounted before the commit');
  deepEqual(decodes, ['statue', 'statue'], 'undo decodes nothing');
  equal(released.size, 2, 'the undone revision is freed');
  deepEqual(shape(built, 'statue-a'), {triangles: 32, top: 0, shadows: false});
  deepEqual(view.history().map(entry => [entry.tick, entry.kind]), [[35, 'commit'], [60, 'undo']]);
  throws(() => view.undo(world.tick), /nothing to undo/);
  advance(10);
  deepEqual(world.checkpoint(), control.checkpoint());
});

test('a second commit frees the generation that can no longer be restored, and the built scene owns what is mounted', async t => {
  const first = await catalogOf(FLAT), second = await catalogOf(SCULPTED), third = await catalogOf(TALLER, plate(2));
  const {built, view, decodes, released} = await mount(t, first);
  const original = new Map([...built.assets].map(([node, asset]) => [node, asset.root]));
  await view.stage(second);
  view.commit(4);
  const sculpted = ['statue-a', 'statue-b'].map(node => built.assets.get(node).root);
  const preview = await view.stage(third);
  deepEqual(preview.changes.map(change => [change.asset, change.nodes.length, change.triangles]), [['statue', 2, 256], ['marker', 1, 8]]);
  deepEqual(preview.unchanged, []);
  equal(released.size, 0);
  view.commit(9);
  equal(released.size, 2);
  ok(['statue-a', 'statue-b'].every(node => released.has(original.get(node))), 'only the first statue roots');
  equal(shape(built, 'statue-a').top, Math.fround(.7));
  equal(shape(built, 'marker').triangles, 8);
  view.undo(9);
  ok(['statue-a', 'statue-b'].every((node, i) => built.assets.get(node).root === sculpted[i]));
  ok(built.assets.get('marker').root === original.get('marker'));
  equal(decodes.length, 5);
  equal(view.release(), false);
  // Whatever is mounted now is released by the scene, not by the view.
  const mounted = [...built.assets.values()].map(asset => asset.root);
  view.dispose();
  ok(mounted.every(root => !released.has(root)));
  built.dispose();
  ok(mounted.every(root => released.has(root)));
});

test('refusals leave the mounted revisions, the staged roots and the decoder as they were', async t => {
  const first = await catalogOf(FLAT), second = await catalogOf(SCULPTED);
  const unchanged = async ({built, view}) => {
    equal(shape(built, 'statue-a').triangles, 32);
    equal(view.current()[0].sha256, first.metadata('statue').sha256);
    equal(view.history().length, 0);
  };

  // Over budget: refused on declared metadata, the decoder is never called.
  const tight = await mount(t, first, {budget: {triangles: 1000}});
  await rejects(tight.view.stage(second), /need 1024 triangles, budget is 1000/);
  deepEqual(tight.decodes, []);
  throws(() => tight.view.commit(1), /nothing staged/);
  await unchanged(tight);
  const narrow = await mount(t, first, {budget: {vertices: 10}});
  await rejects(narrow.view.stage(second), /vertices, budget is 10/);
  deepEqual(narrow.decodes, []);

  // The second decode fails: the first decoded root is freed, nothing is staged.
  const late = await mount(t, first, {failAt: 2});
  await rejects(late.view.stage(second), /decoder stopped/);
  deepEqual(late.decodes, ['statue', 'statue']);
  equal(late.released.size, 1);
  throws(() => late.view.commit(1), /nothing staged/);
  await unchanged(late);
  equal((await late.view.stage(second)).changes.length, 1, 'a later stage works');
  equal(late.view.discard(), true);
  equal(late.released.size, 3, 'discarded roots are freed');
  equal(late.view.discard(), false);
  await unchanged(late);

  const plain = await mount(t, first);
  await rejects(plain.view.stage(await createAssetCatalog([record('marker', plate(1))])), /revision catalog lacks asset statue/);
  const banner = makeBanner();
  await rejects(plain.view.stage(await createAssetCatalog([record('statue', banner), record('marker', plate(1))])),
    /animated asset statue: say in animators who moves node statue-a, or null/);
  const aborted = new AbortController();
  aborted.abort();
  await rejects(plain.view.stage(second, {signal: aborted.signal}), {name: 'AbortError'});
  deepEqual(plain.decodes, []);
  // The same catalog again is a no-op: nothing decoded, nothing to commit.
  deepEqual(await plain.view.stage(first), {changes: [], unchanged: ['statue', 'marker'], cost: {triangles: 0, vertices: 0}});
  throws(() => plain.view.commit(1), /nothing staged/);
  // One stage at a time.
  const running = plain.view.stage(second);
  await rejects(plain.view.stage(second), /already in progress/);
  await running;
  // Ticks are integers and never go backwards; a refused commit keeps the stage.
  for (const bad of [-1, 1.5, NaN, '3']) throws(() => plain.view.commit(bad), /non-negative integer/);
  plain.view.commit(12);
  throws(() => plain.view.undo(11), /before the last swap at tick 12/);
  await plain.view.stage(first);
  throws(() => plain.view.commit(11), /before the last swap at tick 12/);
  equal(shape(plain.built, 'statue-a').triangles, 512);
  plain.view.commit(12);
  equal(shape(plain.built, 'statue-a').triangles, 32);

  // An undo while a stage is decoding invalidates that stage.
  const racing = await mount(t, first);
  await racing.view.stage(second);
  racing.view.commit(1);
  const overtaken = racing.view.stage(await catalogOf(TALLER));
  racing.view.undo(2);
  await rejects(overtaken, /mounted revisions changed while staging/);
  throws(() => racing.view.commit(3), /nothing staged/);
  equal(shape(racing.built, 'statue-b').triangles, 32);

  racing.view.dispose();
  await rejects(racing.view.stage(second), /disposed/);
  throws(() => createAssetRevisions({}, scene, {assetCatalog: first}), /expected a scene built with assets/);
  throws(() => createAssetRevisions(plain.built, {nodes: [{id: 'ghost', asset: 'statue'}]}, {assetCatalog: first}), /node ghost is not mounted/);
  throws(() => createAssetRevisions(plain.built, scene, {assetCatalog: first, budget: {triangles: -1}}), /triangle budget/);
});

test('what is shown stays that of the document as it was, awaited or not, whatever is written in it afterwards', async t => {
  const first = await catalogOf(FLAT), next = await catalogOf(SCULPTED), assets = await prepareSceneAssets(first); t.after(() => assets.dispose());
  for (const awaited of [true, false]) {
    const written = structuredClone(scene), built = awaited ? await buildSceneV2WithAssets(written, {assetCatalog: first}) : buildSceneV2(written, {assets}), revisions = createAssetRevisions(built, written, {assetCatalog: first});
    const shade = id => { const seen = []; built.assets.get(id).root.traverse(o => { if (o.isMesh) seen.push(o.castShadow); }); return seen; };
    deepEqual([shade('statue-a'), shade('statue-b')], [[false], [true]]);
    // Whoever wrote it goes on: another statue casts the shadow, a node is gone, and one is of nothing that there is.
    Object.assign(written.nodes.find(({id}) => id === 'statue-a'), {castsShadow: true}); delete written.nodes.find(({id}) => id === 'statue-b').castsShadow; written.nodes.splice(3, 1, {id: 'nobody', asset: 'nothing'});
    await revisions.stage(next); const {changes} = revisions.commit(5);
    deepEqual(changes.map(({asset, nodes}) => [asset, nodes]), [['statue', ['statue-a', 'statue-b']]]); deepEqual([shade('statue-a'), shade('statue-b')], [[false], [true]], awaited ? 'awaited' : 'at once');
    revisions.dispose(); built.dispose();
  }
});
