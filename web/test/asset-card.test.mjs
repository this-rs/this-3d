// What a catalogue says of an asset besides its bytes: its size at rest and the length of its clips, against what Three makes of
// the same file; its collider and its levels, declared once and used by a world, by a page and by a pack of levels.
import test from 'node:test';
import {deepEqual, equal, match, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Box3, Group, Matrix4, Object3D, Quaternion, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {POSITION_MORPH_PROFILE, assetLevels, createAssetCatalog, inspectLocalGlb, placeAsset} from '@this-rs/3d/assets';
import {createAssetLod} from '@this-rs/3d/asset-lod';
import {createIncrementalLevelPackCooker} from '@this-rs/3d/level-pack';
import {loadPackedLevel} from '@this-rs/3d/level-pack/load';
import {createWorld} from '@this-rs/3d/world';
import {cookStaticMeshGlb} from '../authoring/mesh-asset.js';
import {dice} from './fixtures/turns.mjs';
import {leafAsset} from './fixtures/rig-glb.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex'), record = (id, bytes, more = {}) => ({id, bytes, sha256: digest(bytes), license: 'CC0-1.0', provenance: 'made by this test', ...more});
const parse = bytes => new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
/** The same file by Three: every point where its nodes and its bones have it. */
async function byThree(bytes) {
  const {scene, animations} = await parse(bytes); scene.updateMatrixWorld(true); scene.traverse(node => node.skeleton?.update());
  const {min, max} = new Box3().setFromObject(scene, true);
  return {bounds: {min: min.toArray(), max: max.toArray()}, seconds: animations.map(({name, duration}) => [name, duration])};
}
const near = (a, b, within, label) => ok(a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) <= within), `${label}: ${a} for ${b}`);
/** A file of nodes under nodes, turned and stretched one after the other, whose points are drawn at random; the last mesh is carried by four bones. */
function tangled(seed) {
  const {random, between, direction} = dice(seed), accessors = [], bufferViews = [], parts = []; let offset = 0;
  const put = (data, componentType, type, count, more = {}) => { const bytes = Buffer.from(data.buffer), pad = Buffer.alloc((4 - bytes.length % 4) % 4); bufferViews.push({buffer: 0, byteOffset: offset, byteLength: bytes.length}); accessors.push({bufferView: bufferViews.length - 1, componentType, type, count, ...more}); parts.push(bytes, pad); offset += bytes.length + pad.length; return accessors.length - 1; };
  const floats = (values, type, count) => put(Float32Array.from(values), 5126, type, count), triple = size => [0, 1, 2].map(() => between(-size, size)), turn = () => { const half = between(-1.5, 1.5); return [...direction().map(v => v * Math.sin(half)), Math.cos(half)]; };
  const placed = () => {
    const [translation, rotation, scale] = [triple(2), turn(), triple(1).map(v => v + 1.3)];
    // Said in one matrix, as a file may.
    return random() < .3 ? {matrix: new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale)).toArray()} : {translation, rotation, scale};
  };
  const mesh = (many, more = {}) => ({primitives: [{attributes: {POSITION: floats(Array.from({length: many}, () => triple(1)).flat(), 'VEC3', many), ...more}}]});
  const [bones, many] = [4, 12], joints = Uint8Array.from({length: 4 * many}, () => random() * bones), shares = Array.from({length: many}, () => { const four = [0, 1, 2, 3].map(() => 1 + Math.floor(60 * random())); four[3] = 255 - four[0] - four[1] - four[2]; return four; }).flat();
  const skinned = mesh(many, {JOINTS_0: put(joints, 5121, 'VEC4', many), WEIGHTS_0: put(Uint8Array.from(shares), 5121, 'VEC4', many, {normalized: true})}), back = floats(Array.from({length: bones}, () => [...triple(1), 0, ...triple(1), 0, ...triple(1), 0, ...triple(1), 1]).flat(), 'MAT4', bones);
  const nodes = [{name: 'a', children: [1, 2], ...placed()}, {name: 'b', mesh: 0, children: [3], ...placed()}, {name: 'c', mesh: 1, ...placed()}, {name: 'd', mesh: 0, ...placed()}, {name: 'e', children: [5, 6], ...placed()}, {name: 'f', children: [7], ...placed()}, {name: 'g', ...placed()}, {name: 'h', ...placed()}, {name: 'i', mesh: 2, skin: 0, ...placed()}];
  const clocks = [between(.2, 1), between(1, 3)].map(end => floats([0, end / 3, end], 'SCALAR', 3)), moves = floats([...triple(1), ...triple(1), ...triple(1)], 'VEC3', 3), first = turn(), turns = floats([...first, ...turn(), ...first.map(v => -v)], 'VEC4', 3);
  const bin = Buffer.concat(parts), doc = {asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0, 4, 8]}], nodes, meshes: [mesh(6), mesh(9), skinned], skins: [{joints: [4, 5, 6, 7], inverseBindMatrices: back}], accessors, bufferViews,
    animations: [{name: 'away', samplers: [{input: clocks[0], output: moves}, {input: clocks[1], output: turns}], channels: [{sampler: 0, target: {node: 1, path: 'translation'}}, {sampler: 1, target: {node: 6, path: 'rotation'}}]}, {name: 'round', samplers: [{input: clocks[1], output: turns}], channels: [{sampler: 0, target: {node: 5, path: 'rotation'}}]}]};
  // The meshes above were still putting their points aside.
  const whole = Buffer.concat(parts); doc.buffers = [{byteLength: whole.length}]; ok(whole.length >= bin.length);
  const raw = Buffer.from(JSON.stringify(doc)), json = Buffer.concat([raw, Buffer.alloc((4 - raw.length % 4) % 4, 0x20)]), head = Buffer.alloc(20), chunk = Buffer.alloc(8);
  [0x46546c67, 2, 28 + json.length + whole.length, json.length, 0x4e4f534a].forEach((x, k) => head.writeUInt32LE(x, 4 * k)); chunk.writeUInt32LE(whole.length); chunk.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, json, chunk, whole]);
}
const block = (width, height, depth) => { const [x, y, z] = [width / 2, height / 2, depth / 2]; return {positions: [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]], faces: [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]].map(vertices => ({vertices}))}; };
/** The same box, the far one of twelve triangles and the near one of forty-eight. */
function fine(width, height, depth) {
  const {positions, faces} = block(width, height, depth), points = positions.map(point => [...point]), halves = new Map(), half = (a, b) => { const key = Math.min(a, b) + '-' + Math.max(a, b); if (!halves.has(key)) { halves.set(key, points.length); points.push(points[a].map((v, k) => (v + points[b][k]) / 2)); } return halves.get(key); };
  return {positions: points, faces: faces.flatMap(({vertices: [a, b, c]}) => { const [ab, bc, ca] = [half(a, b), half(b, c), half(c, a)]; return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]].map(vertices => ({vertices})); })};
}
const BOX = {kind: 'box', halfExtents: [.4, .3, .2]}, crates = () => { const [near_, far] = [cookStaticMeshGlb(fine(.8, .6, .4)), cookStaticMeshGlb(block(.8, .6, .4))]; return [record('crate', near_, {collider: BOX, lod: {levels: [{asset: 'crate.far', from: 12}]}}), record('crate.far', far)]; };

test('the size at rest and the length of the clips are those that Three finds in the same bytes', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const bytes = tangled(seed), card = inspectLocalGlb(bytes), {bounds, seconds} = await byThree(bytes);
    near(card.bounds.min, bounds.min, 1e-5, 'least, ' + seed); near(card.bounds.max, bounds.max, 1e-5, 'most, ' + seed);
    deepEqual(card.motions.map(({name, seconds}) => [name, seconds]), seconds); deepEqual(card.motions.map(({channels, closes}) => [channels, closes]), [[2, false], [1, true]]); equal(card.joints, 4);
    deepEqual(card.clips, card.motions.map(({name}) => name));
  }
  // A size at rest is with the shape that the file rests in.
  const swollen = leafAsset(.5, true, true, {edit: doc => { doc.meshes[0].weights = [.5]; }}), card = inspectLocalGlb(swollen.bytes, {}, POSITION_MORPH_PROFILE), {bounds} = await byThree(swollen.bytes);
  near([...card.bounds.min, ...card.bounds.max], [...bounds.min, ...bounds.max], 1e-6, 'a morph at rest'); equal(card.bounds.max[2], 1);
  // And what is written by hand: a box is as large as it says, and has no clip.
  const plain = inspectLocalGlb(cookStaticMeshGlb(block(.8, .6, .4))); near([...plain.bounds.min, ...plain.bounds.max], [-.4, -.3, -.2, .4, .3, .2], 1e-7, 'a box'); deepEqual([plain.motions, plain.joints], [[], 0]);
});

test('an asset is placed by its ID: the world has the solid that was approved with it, and the picture is nobody to it', async t => {
  const catalog = await createAssetCatalog(crates()), {node, body} = placeAsset(catalog, {id: 'box', asset: 'crate', position: [0, 2, 0], mode: 'dynamic', density: 300, friction: .5});
  deepEqual(body, {id: 'box', mode: 'dynamic', shape: BOX, density: 300, friction: .5}); equal(node.asset, 'crate'); equal(JSON.stringify(node).includes('positions'), false);
  const floor = {id: 'floor', position: [0, -.5, 0], primitive: {kind: 'box', width: 10, height: 1, depth: 10}}, slab = {id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [5, .5, 5]}};
  const document = shown => ({format: 'this.world/1', scene: {version: '2', nodes: [floor, shown]}, simulation: {bodies: [slab, body]}});
  const run = async (shown, assetCatalog) => { const world = await createWorld(document(shown), assetCatalog ? {assetCatalog} : {}); t.after(() => world.dispose()); for (let k = 0; k < 90; k++) world.step(); return world.pose('box'); };
  const seen = await run(node, catalog); near([seen.position[1]], [.3], 2e-3, 'it lies on its collider');
  // By hand, without any asset; and with the picture of something else on the same solid: the same bits.
  deepEqual(await run({id: 'box', position: [0, 2, 0], primitive: {kind: 'box', width: .8, height: .6, depth: .4}}), seen); deepEqual(await run({...node, asset: 'crate.far'}, catalog), seen);
  // What only shows touches nobody, and what has no collider is not given one.
  deepEqual(Object.keys(placeAsset(catalog, {id: 'far', asset: 'crate.far', mode: 'none'})), ['node']);
  for (const [place, why] of [[{id: 'a', asset: 'crate.far'}, /without a collider/], [{id: 'a', asset: 'nobody'}, /unknown asset/], [{id: 'a', asset: 'crate', mode: 'loose'}, /fixed, kinematic/], [{id: 'a', asset: 'crate', position: [0, 0, 1e6]}, /position/], [{id: 'a', asset: 'crate', rotation: [1, 1, 0, 0]}, /quaternion/],
    [{id: 'a', asset: 'crate', velocity: [1, 0, 0]}, /unknown field/], [{id: 'a', asset: 'crate', url: 'https://example.com'}, /unknown field/], [{id: 'a', asset: 'crate', mode: 'none', density: 1}, /unknown field/]]) throws(() => placeAsset(catalog, place), why);
  const hull = await createAssetCatalog([record('wedge', cookStaticMeshGlb(block(1, 1, 1)), {collider: {kind: 'convexHull', points: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]}})]);
  equal(placeAsset(hull, {id: 'w', asset: 'wedge'}).body.mode, 'fixed'); throws(() => placeAsset(hull, {id: 'w', asset: 'wedge', mode: 'dynamic'}), /only a fixed body/);
});

test('what stands for an asset from further away is declared with it, and is lighter', async () => {
  const catalog = await createAssetCatalog(crates()), {levels, hysteresis} = assetLevels(catalog, 'crate');
  deepEqual([levels, hysteresis], [[{asset: 'crate', from: 0, triangles: 48}, {asset: 'crate.far', from: 12, triangles: 12}], .5]); deepEqual(assetLevels(catalog, 'crate.far').levels, [{asset: 'crate.far', from: 0, triangles: 12}]);
  // The distances are those that a view takes.
  const root = new Group(), lod = createAssetLod(root, levels.map(({asset, from}) => { const node = new Object3D(); root.add(node); return {id: asset, from, node}; }), {hysteresis});
  deepEqual([5, 12.4, 12.6, 11.6, 11.4].map(distance => lod.sample(distance).id), ['crate', 'crate', 'crate.far', 'crate.far', 'crate']);
  const [near_, far] = crates(), with_ = lod => createAssetCatalog([{...near_, lod}, far]);
  for (const [lod, why] of [[{levels: []}, /one to seven/], [{levels: [{asset: 'crate', from: 5}]}, /one to seven/], [{levels: [{asset: 'crate.far', from: .5}]}, /hysteresis/], [{levels: [{asset: 'crate.far', from: 5}, {asset: 'crate.far', from: 9}]}, /one to seven/], [{levels: [{asset: 'gone', from: 5}]}, /unknown asset ID gone/], [{levels: [{asset: 'crate.far', from: 5}], path: 'x'}, /one to seven/], [{levels: [{asset: 'crate.far', from: 5, url: 'x'}]}, /one to seven/]]) await rejects(with_(lod), why);
  await rejects(createAssetCatalog([near_, {...far, lod: {levels: [{asset: 'crate', from: 5}]}}]), /no lighter/);
  for (const collider of [{kind: 'sphere', radius: 0}, {kind: 'mesh'}, {kind: 'box', halfExtents: [1, 1]}, null]) await rejects(createAssetCatalog([{...far, collider}]), /collider of crate\.far/);
});

test('nobody changes a card, and an agent is only told names', async () => {
  const [near_, far] = crates(), collider = structuredClone(BOX), catalog = await createAssetCatalog([{...near_, collider}, far]); collider.halfExtents[0] = 9;
  const card = catalog.metadata('crate'); deepEqual(card.collider, BOX); card.collider.halfExtents[1] = 9; card.bounds.min[0] = 9; card.lod.levels.length = 0; const again = catalog.metadata('crate');
  deepEqual(again.collider, BOX); near(again.bounds.min, [-.4, -.3, -.2], 1e-7, 'its size'); equal(again.lod.levels.length, 1);
  placeAsset(catalog, {id: 'a', asset: 'crate'}).body.shape.halfExtents[2] = 9; deepEqual(catalog.metadata('crate').collider, BOX);
  deepEqual(catalog.list(), [{id: 'crate', clips: []}, {id: 'crate.far', clips: []}]);
});

test('a pack of levels carries the card, and what stands for an asset that its nodes name', async () => {
  const catalog = await createAssetCatalog(crates()), {node, body} = placeAsset(catalog, {id: 'box', asset: 'crate', position: [0, 1, 0]});
  const level = {id: 'yard', document: {format: 'this.world/1', scene: {version: '2', nodes: [node]}, simulation: {bodies: [body]}}}, {text} = await createIncrementalLevelPackCooker().cook([level], {assetCatalog: catalog}), loaded = await loadPackedLevel(text, 'yard');
  deepEqual(loaded.assetCatalog.metadata('crate'), catalog.metadata('crate')); deepEqual(assetLevels(loaded.assetCatalog, 'crate'), assetLevels(catalog, 'crate')); equal(loaded.assetCatalog.list().length, 2);
  // A collider that is changed on the way is not the one that was approved; nor is a level that is left behind.
  const pack = JSON.parse(text), changed = edit => { const other = structuredClone(pack); edit(other); return JSON.stringify(other) + '\n'; };
  match(text, /"halfExtents":\[0\.4,0\.3,0\.2\]/); await rejects(loadPackedLevel(changed(({assets}) => { assets[0].collider.halfExtents[1] = .2; }), 'yard'), /digest mismatch/);
  await rejects(loadPackedLevel(changed(({assets}) => { delete assets[0].lod; }), 'yard'), /digest mismatch/); await rejects(loadPackedLevel(changed(({levels}) => { levels[0].assetIds.pop(); }), 'yard'), /mismatch/);
  // One whose assets declare nothing is what it was.
  const bare = await createAssetCatalog(crates().map(({collider, lod, ...row}) => row)), {text: plain} = await createIncrementalLevelPackCooker().cook([{...level, document: {...level.document, simulation: {}}}], {assetCatalog: bare});
  deepEqual(Object.keys(JSON.parse(plain).assets[0]).sort(), ['base64', 'id', 'license', 'provenance', 'sha256']); equal(JSON.parse(plain).assets.length, 1);
});
