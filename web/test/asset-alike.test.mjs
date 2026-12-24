// What a node that shows an asset is made of: the material of its document or that of its own file, the shadows, the rim around
// it, whichever way it was decoded and whatever revision it is at.
import {deepEqual, equal, notEqual, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3} from 'three';
import {createAssetRevisions} from '@this-rs/3d/asset-revisions';
import {ASSET_LIMITS, createAssetCatalog} from '@this-rs/3d/assets';
import {cookStaticMeshGlb} from '@this-rs/3d/mesh-authoring';
import {buildSceneV2, buildSceneV2WithAssets, prepareSceneAssets} from '@this-rs/3d/scene-v2';
import {catalogue} from '../examples/same-picture/generate.mjs';
import {makeBanner} from '../examples/asset-witness/banner.mjs';
import {disposeAssetRoots} from '../src/asset-scene-resources.js';
import {loadAssetGlb} from '../src/asset-three.js';
import {validateGpuOpticsScene} from '../src/optics-gpu.js';
import {createRays} from '../src/rays-scene.js';
import {joined, meshesOf, wear} from '../src/scene-assets.js';
import {changesOf} from '../src/shade.js';

const record = (id, bytes) => ({id, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), license: 'CC0-1.0', provenance: 'asset-alike.test.mjs'});
const lamp = {kind: 'directional', direction: [1, -1, 0], castsShadow: true}, clay = {id: 'clay', baseColor: [.7, .3, .1]}, glass = {id: 'glass', transmission: 1};
const doc = (nodes, more = {}) => ({version: '2', materials: [clay, glass], lights: [lamp], nodes, ...more});
/** Six times the volume that triangles hold: with none missing and none turned, that of the body. */
const holds = geometry => {
  const {position} = geometry.attributes, at = k => new Vector3().fromBufferAttribute(position, geometry.index.getX(k));
  let sum = 0;
  for (let k = 0; k < geometry.index.count; k += 3) sum += at(k).dot(at(k + 1).cross(at(k + 2)));
  return sum;
};
/** The very same objects in the same order. Never hand meshes to `deepEqual`: where they differ it would print all that they hold. */
const same = (a, b) => a.flat().length === b.flat().length && a.flat().every((one, k) => one === b.flat()[k]);
const watched = resource => { const freed = {n: 0}; resource.addEventListener('dispose', () => freed.n++); return freed; };

test('a catalogue says what an asset can wear, and whether it ever moves by itself', async () => {
  const assetCatalog = await catalogue(), told = id => { const {uvs, colors, still, vertices, triangles} = assetCatalog.metadata(id); return {uvs, colors, still, vertices, triangles}; };
  deepEqual(told('bust'), {uvs: false, colors: false, still: true, vertices: 262, triangles: 520});
  deepEqual(told('painted'), {uvs: false, colors: true, still: true, vertices: 290, triangles: 520});
  deepEqual(told('crate'), {uvs: true, colors: false, still: true, vertices: 24, triangles: 12});
  // A material goes over all of an asset: it has coordinates where every slot of it has some.
  const uv = [[0, 0], [1, 0], [0, 1]], mixed = cookStaticMeshGlb({positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], faces: [{vertices: [0, 1, 2]}, {vertices: [0, 1, 3], uv, material: 1}]});
  equal((await createAssetCatalog([record('mixed', mixed)])).metadata('mixed').uvs, false);
  const banner = await createAssetCatalog([record('banner', makeBanner())]);
  equal(banner.metadata('banner').still, false);
  await rejects(prepareSceneAssets(banner), /asset banner moves by itself/);
  // The tracer admits as much of an asset as this does.
  const rust = readFileSync(new URL('../../crates/optics/src/static_assets.rs', import.meta.url), 'utf8');
  const most = name => rust.match(new RegExp(`const ${name}: usize = ([\\d_ *]+);`))[1].split('*').reduce((all, n) => all * Number(n.replaceAll('_', '')), 1);
  deepEqual(['MAX_BYTES', 'MAX_CATALOG_BYTES', 'MAX_ASSETS', 'MAX_VERTICES', 'MAX_TRIANGLES'].map(most), ['bytes', 'catalogBytes', 'assets', 'vertices', 'triangles'].map(key => ASSET_LIMITS[key]));
});

test('a node has its asset wear its material; without one it wears what its own file says', async t => {
  const assetCatalog = await catalogue(), nodes = [{id: 'a', asset: 'painted'}, {id: 'b', asset: 'painted', material: 'clay', castsShadow: true, receivesShadow: true}, {id: 'c', asset: 'bust', material: 'clay'}, {id: 'd', parent: 'c', primitive: {kind: 'box'}}];
  const assets = await prepareSceneAssets(assetCatalog), built = [await buildSceneV2WithAssets(doc(nodes), {assetCatalog}), buildSceneV2(doc(nodes), {assets})];
  t.after(() => { for (const one of built) one.dispose(); assets.dispose(); });
  for (const {objects, assets: shown} of built) {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(id => meshesOf(objects.get(id)));
    // Two slots, white and rough, under the colours of their corners.
    equal(a.length, 2);
    for (const {material} of a) deepEqual([material.color.getHex(), material.roughness, material.metalness, material.vertexColors, material.isMeshPhysicalMaterial], [0xffffff, 1, 0, true, undefined]);
    // One body, in the one material that the document has for it, wherever it is worn.
    deepEqual([b.length, c.length], [1, 1]);
    ok(b[0].material === c[0].material && b[0].material.isMeshPhysicalMaterial && !b[0].material.vertexColors);
    deepEqual([b[0].castShadow, b[0].receiveShadow, c[0].castShadow], [true, true, false]);
    const whole = holds(joined(shown.get('a').root, a));
    ok(whole > 1 && Math.abs(holds(b[0].geometry) / whole - 1) < 1e-6, 'nothing of it is missing or turned');
    // What stands on a body is not of it.
    ok(d.length === 1 && d[0] !== c[0]);
  }
});

test('several meshes are one where their nodes have them, and look out as before', () => {
  // A quarter of a pyramid, and its image in a mirror: by its own frame the second is wound the other way.
  const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3], 3));
  geometry.setAttribute('normal', new Float32BufferAttribute([-1, -1, -1, 1, 0, 0, 0, 1, 0, 0, 0, 1].map((v, k) => k < 3 ? v / Math.sqrt(3) : v), 3)).setIndex([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  const root = new Group(), turned = new Group(), [half, other] = [0, 1].map(() => new Mesh(geometry, new MeshStandardMaterial()));
  other.scale.x = -1; turned.rotation.z = Math.PI / 2; turned.position.set(5, 0, 0); turned.add(other); root.add(half, turned); root.position.y = 9;
  const one = joined(root, [half, other]), {position, normal} = one.attributes, near = (attribute, k, place) => ok(new Vector3().fromBufferAttribute(attribute, k).distanceTo(new Vector3(...place)) < 1e-6, `${k}: ${place}`);
  equal(holds(geometry), 6);
  ok(Math.abs(holds(one) - 12) < 1e-9, 'twice as much, none of it inside out');
  // In the frame of the root, wherever that is: a metre along −X, turned by a right angle.
  near(position, 5, [5, -1, 0]); near(normal, 5, [0, -1, 0]); near(normal, 6, [-1, 0, 0]); near(position, 1, [1, 0, 0]);
  equal(one.attributes.uv, undefined);
});

test('a catalogue that is prepared is decoded once, and what is built of it leaves that to it', async () => {
  const assetCatalog = await catalogue(), assets = await prepareSceneAssets(assetCatalog, {ids: ['bust', 'painted']}), nodes = [{id: 'a', asset: 'bust'}, {id: 'b', asset: 'bust', position: [1, 0, 0]}, {id: 'c', asset: 'painted', material: 'clay'}];
  const [first, second] = [buildSceneV2(doc(nodes), {assets}), buildSceneV2(doc(nodes), {assets})], mesh = (built, id) => meshesOf(built.objects.get(id))[0];
  for (const id of ['b', 'c']) equal(mesh(first, id).geometry, mesh(second, id).geometry);
  equal(mesh(first, 'a').geometry, mesh(first, 'b').geometry);
  // Each scene has its materials: a lamp of its own casts the shadows on them.
  notEqual(mesh(first, 'a').material, mesh(second, 'a').material);
  const freed = [mesh(first, 'a').geometry, mesh(first, 'c').geometry].map(watched), worn = [first, second].map(built => watched(mesh(built, 'a').material));
  first.dispose();
  deepEqual([...freed, ...worn].map(({n}) => n), [0, 0, 1, 0]);
  throws(() => buildSceneV2(doc([{id: 'a', asset: 'crate'}]), {assets}), /asset crate was not prepared/);
  throws(() => buildSceneV2(doc([{id: 'a', asset: 'other'}]), {assets}), /unknown catalog ID/);
  throws(() => buildSceneV2(doc(nodes)), /approved host asset catalog required/);
  second.dispose(); assets.dispose(); assets.dispose();
  deepEqual(freed.map(({n}) => n), [1, 1]);
  throws(() => buildSceneV2(doc(nodes), {assets}), /before it is disposed of/);
  await rejects(prepareSceneAssets(assetCatalog, {ids: ['bust', 'other']}), /unknown catalog ID other/);
  const aborted = new AbortController(); aborted.abort(new Error('enough'));
  await rejects(prepareSceneAssets(assetCatalog, {signal: aborted.signal}), /enough/);
});

test('what an asset wore is released as it takes a material that is not its own, which it never disposes of', async () => {
  const {scene: root} = await loadAssetGlb(await catalogue(), 'painted'), before = []; root.traverse(o => { if (o.isMesh) before.push(watched(o.material), watched(o.geometry)); });
  const lent = new MeshStandardMaterial(), kept = watched(lent);
  wear(root, lent);
  deepEqual(before.map(({n}) => n), [1, 1, 1, 1], 'two slots became one body');
  const [body] = root.children, whole = watched(body.geometry);
  equal(body.material, lent);
  wear(root, lent);
  equal(root.children[0], body, 'and it is one already');
  disposeAssetRoots([root]);
  deepEqual([whole.n, kept.n], [1, 0]);
  // One of a single slot keeps its mesh, and leaves the material alone.
  const {scene: single} = await loadAssetGlb(await catalogue(), 'bust'), [mesh] = single.children, worn = watched(mesh.material), shape = watched(mesh.geometry);
  wear(single, lent);
  deepEqual([single.children[0] === mesh, mesh.material === lent, worn.n, shape.n], [true, true, 1, 0]);
  disposeAssetRoots([single]);
});

test('a revision wears what its node does, under the same lamp and with the rim around it', async t => {
  const first = await catalogue(), rows = first.list().map(({id}) => [id, new Uint8Array(first.read(id))]), other = await createAssetCatalog(rows.map(([id, bytes]) => record(id, id === 'bust' ? rows.find(([id]) => id === 'painted')[1] : bytes)));
  const nodes = [{id: 'a', asset: 'bust', receivesShadow: true}, {id: 'b', asset: 'bust', material: 'clay', castsShadow: true, receivesShadow: true}, {id: 'c', asset: 'crate', material: 'worn'}], scene = doc(nodes, {
    textures: [{id: 't', kind: 'procedural', procedural: {type: 'checker'}}], materials: [clay, glass, {id: 'worn', baseColorTexture: 't'}], effects: ['a', 'b'].map(attach => ({id: 'rim-' + attach, kind: 'glow', attach, scale: 1.2}))});
  const built = await buildSceneV2WithAssets(scene, {assetCatalog: first}), view = createAssetRevisions(built, scene, {assetCatalog: first}), rays = createRays(scene, built.objects, built.scene, {effects: built.effects});
  t.after(() => { rays.dispose(); view.dispose(); built.dispose(); });
  const meshes = id => meshesOf(built.objects.get(id)), shells = () => built.effects.shells.map(({handle, host, geometry}) => [handle.parent === host, host, geometry]), was = {a: meshes('a')[0], b: meshes('b')[0]};
  // The shadow that a surface receives is looked up by the law of the scene, and not by Three's: its program is changed.
  const lit = mesh => changesOf(mesh.material) !== mesh.material.onBeforeCompile;
  ok([...meshes('a'), ...meshes('b')].every(lit));
  ok(same(shells(), [[true, was.a, was.a.geometry], [true, was.b, was.b.geometry]]));
  built.scene.updateMatrixWorld(true); built.effects.update(0, built.camera);
  rays.update();
  ok(same(rays.visuals, [was.a, was.b, ...meshes('c')]));
  await view.stage(other); view.commit(1);
  const [now] = meshes('b'), slots = meshes('a');
  ok(now.material === was.b.material); deepEqual([slots.length, meshes('b').length, now.castShadow, now.receiveShadow], [2, 1, true, true]);
  ok([...slots, now].every(lit) && slots.every(({material}) => material.vertexColors));
  // Around both slots, the shell is one, in the frame of the asset.
  const [[held, host, geometry], [, around, shape]] = shells();
  ok(held && host === built.assets.get('a').root && Math.abs(holds(geometry) / holds(shape) - 1) < 1e-6 && around === now && shape === now.geometry);
  built.scene.updateMatrixWorld(true); built.effects.update(1, built.camera); rays.update();
  ok(same(rays.visuals, [...slots, now, ...meshes('c')]), 'and a ray meets that');
  const joinedOnce = watched(geometry);
  view.undo(2);
  ok(same([...meshes('a'), ...meshes('b')], [was.a, was.b])); equal(joinedOnce.n, 1);
  ok(same(shells(), [[true, was.a, was.a.geometry], [true, was.b, was.b.geometry]]));
  rays.update();
  ok(same(rays.visuals, [was.a, was.b, ...meshes('c')]));
  // As many meshes as before, and others.
  const third = await createAssetCatalog(rows.map(([id, bytes]) => record(id, id === 'bust' ? rows.find(([id]) => id === 'crate')[1] : bytes)));
  await view.stage(third); view.commit(3); rays.update();
  ok(meshes('a')[0] !== was.a && meshes('a').length === 1);
  ok(same(rays.visuals, [...meshes('a'), ...meshes('b'), ...meshes('c')]));
  // A body without coordinates cannot be what the textured one becomes, and nothing is decoded for it.
  const bare = await createAssetCatalog(rows.map(([id]) => record(id, rows[0][1])));
  await rejects(view.stage(bare), /needs an asset that has texture coordinates/);
  throws(() => createAssetRevisions(built, {...scene, nodes: nodes.map(node => node.id === 'b' ? {...node, material: 'glass'} : node)}, {assetCatalog: first}), /node b lets light through/);
});

test('the view without Three admits what was prepared for it', async t => {
  const assets = await prepareSceneAssets(await catalogue()), scene = doc([{id: 'a', asset: 'bust', material: 'glass'}, {id: 'b', asset: 'painted'}]);
  t.after(() => assets.dispose());
  deepEqual(validateGpuOpticsScene(scene, {assets}), scene);
  throws(() => validateGpuOpticsScene(scene), /approved host asset catalog required/);
  throws(() => validateGpuOpticsScene(scene, {assets: {...assets}}), /what prepareSceneAssets returns/);
});
