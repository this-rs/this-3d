import test from 'node:test';
import {deepEqual, equal, notEqual, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Matrix4, Quaternion, Vector3} from 'three';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {GLB_IMPORT_FORMAT, GLB_IMPORT_UNITS, importGlb} from '@this-rs/3d/glb-import';
import {cookLevelPack, loadPackedLevel} from '@this-rs/3d/level-pack';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {leafAsset} from './fixtures/rig-glb.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const asset = (id, bytes) => ({id, bytes, sha256: sha256(bytes), license: 'CC0-1.0', provenance: 'Original synthetic import fixture'});
// A bracket drawn in centimetres with Z up: one triangle under a node moved 10 cm along X.
// Its first vertex is the known one: (100, 20, 250) cm in the node, so (110, 20, 250) cm in the file.
const KNOWN = [100, 20, 250], OFFSET = [10, 0, 0];
function glb(json, floats = []) {
  const raw = Buffer.from(JSON.stringify(json)), length = (raw.length + 3) & ~3, bin = floats.length * 4;
  const bytes = Buffer.alloc(20 + length + (bin ? 8 + bin : 0));
  bytes.writeUInt32LE(0x46546c67, 0); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(length, 12); bytes.writeUInt32LE(0x4e4f534a, 16);
  bytes.fill(32, 20, 20 + length); raw.copy(bytes, 20);
  if (bin) {
    bytes.writeUInt32LE(bin, 20 + length); bytes.writeUInt32LE(0x004e4942, 24 + length);
    floats.forEach((value, i) => bytes.writeFloatLE(value, 28 + length + 4 * i));
  }
  return new Uint8Array(bytes);
}
const bracket = (extra = {}) => glb({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}],
  nodes: [{name: 'bracket', mesh: 0, translation: OFFSET}], buffers: [{byteLength: 36}], bufferViews: [{buffer: 0, byteLength: 36}],
  accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [100, 20, 250]}],
  meshes: [{primitives: [{attributes: {POSITION: 0}}]}], ...extra}, [...KNOWN, 0, 0, 0, 50, 0, 0]);
function parse(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), length = view.getUint32(12, true);
  return {json: JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length))), bin: bytes.subarray(28 + length)};
}
const near = (actual, expected, tolerance = 1e-6) =>
  ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= tolerance), `${actual} ≠ ${expected}`);
/** World position of vertex `index` of the first mesh under `root`, after skinning. */
function vertex(root, index = 0) {
  let mesh;
  root.traverse(object => { if (!mesh && object.isMesh) mesh = object; });
  root.updateMatrixWorld(true);
  return mesh.getVertexPosition(index, new Vector3()).applyMatrix4(mesh.matrixWorld).toArray();
}

test('a known vertex of a centimetre, Z-up source lands at its place in metres, Y up',async()=>{
  const imported = importGlb(bracket(), {unit: 'cm', up: 'z'});
  deepEqual({...imported.report, matrix: undefined}, {format: GLB_IMPORT_FORMAT, unit: 'cm', up: 'z', scale: .01, changed: true, roots: 1, matrix: undefined});
  // (110, 20, 250) cm with Z up is 1.10 m along X, 2.50 m up and 0.20 m towards −Z.
  const expected = [1.1, 2.5, -.2];
  // 1. By hand, from the file alone: wrapper matrix × node translation × vertex.
  const {json, bin} = parse(imported.bytes), wrapper = json.nodes[json.scenes[0].nodes[0]];
  equal(json.scenes[0].nodes.length, 1); deepEqual(wrapper.children, [0]);
  deepEqual(json.extras, {'this.import': {format: GLB_IMPORT_FORMAT, unit: 'cm', up: 'z'}});
  const local = [0, 1, 2].map(k => new DataView(bin.buffer, bin.byteOffset).getFloat32(4 * k, true));
  const moved = local.map((value, k) => value + json.nodes[0].translation[k]), m = wrapper.matrix;
  near([0, 1, 2].map(row => m[row] * moved[0] + m[4 + row] * moved[1] + m[8 + row] * moved[2] + m[12 + row]), expected, 1e-12);
  // The vertex data itself is untouched: still centimetres, still the same bytes.
  deepEqual(sha256(bin), sha256(parse(bracket()).bin)); near(local, KNOWN, 0);
  // 2. Through the engine: catalog admission, then the built scene.
  const catalog = await createAssetCatalog([asset('bracket', imported.bytes), asset('raw', bracket())]);
  const scene = {version: '2', nodes: [{id: 'part', asset: 'bracket'}, {id: 'unconverted', asset: 'raw'}]};
  const built = await buildSceneV2WithAssets(scene, {assetCatalog: catalog});
  try {
    near(vertex(built.objects.get('part')), expected);
    // Without the import the same file is read as metres, Y up: a hundred times too far, and lying down.
    near(vertex(built.objects.get('unconverted')), [110, 20, 250]);
  } finally { built.dispose(); }
  // 3. Through a cooked level pack, placed by its node.
  const level = {id: 'workshop', document: {format: 'this.world/1', scene: {version: '2', nodes: [{id: 'part', asset: 'bracket', position: [5, 0, 0]}]}}};
  const text = await cookLevelPack([level], {assetCatalog: catalog});
  equal(await cookLevelPack([level], {assetCatalog: catalog}), text);
  const loaded = await loadPackedLevel(text, 'workshop');
  const packed = await buildSceneV2WithAssets(loaded.document.scene, {assetCatalog: loaded.assetCatalog});
  try { near(vertex(packed.objects.get('part')), [6.1, 2.5, -.2]); } finally { packed.dispose(); }
});

test('metres and Y up is the same bytes; a conversion is deterministic, keeps other extras and is refused a second time',()=>{
  const source = bracket({extras: {author: 'fixture'}});
  const same = importGlb(source);
  ok(same.bytes === source); equal(same.report.changed, false);
  const once = importGlb(source, {unit: 'cm', up: 'z'}), again = importGlb(source, {unit: 'cm', up: 'z'});
  deepEqual(once.bytes, again.bytes);
  notEqual(sha256(once.bytes), sha256(source));
  deepEqual(parse(once.bytes).json.extras, {author: 'fixture', 'this.import': {format: GLB_IMPORT_FORMAT, unit: 'cm', up: 'z'}});
  equal(once.bytes.length % 4, 0); equal(new DataView(once.bytes.buffer).getUint32(8, true), once.bytes.length);
  throws(() => importGlb(once.bytes, {unit: 'cm', up: 'z'}), /already imported/);
  throws(() => importGlb(once.bytes, {unit: 'mm'}), /already imported/);
  ok(importGlb(once.bytes).bytes === once.bytes, 'declaring metres and Y up on a converted file changes nothing');
  // A file with no binary chunk converts too.
  const empty = glb({asset: {version: '2.0'}, scenes: [{nodes: [0]}], nodes: [{name: 'locator'}]});
  equal(parse(importGlb(empty, {unit: 'ft'}).bytes).json.nodes[1].matrix[0], .3048);
});

test('every unit and both axes: a point one unit along each source axis',()=>{
  for (const [unit, metres] of Object.entries(GLB_IMPORT_UNITS)) for (const up of ['y', 'z']) {
    if (unit === 'm' && up === 'y') continue;
    const {report} = importGlb(bracket(), {unit, up}), m = new Matrix4().fromArray(report.matrix);
    const image = axis => new Vector3(...axis).applyMatrix4(m).toArray();
    near(image([1, 0, 0]), [metres, 0, 0], 1e-15);
    near(image([0, 1, 0]), up === 'z' ? [0, 0, -metres] : [0, metres, 0], 1e-15);
    near(image([0, 0, 1]), up === 'z' ? [0, metres, 0] : [0, 0, metres], 1e-15);
    // A rotation and a uniform scale, nothing else: right-handed, no shear.
    const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
    m.decompose(position, rotation, scale);
    near(scale.toArray(), [metres, metres, metres], 1e-12); near(position.toArray(), [0, 0, 0], 0);
    ok(m.determinant() > 0);
  }
  deepEqual(GLB_IMPORT_UNITS, {m: 1, cm: .01, mm: .001, in: .0254, ft: .3048});
});

test('a skinned, animated asset keeps its motion: every sampled position is the conversion of the source position',async()=>{
  const source = leafAsset(2), imported = importGlb(new Uint8Array(source.bytes), {unit: 'cm', up: 'z'});
  const catalog = await createAssetCatalog([source, asset('leaf-cm', imported.bytes)]);
  const built = await buildSceneV2WithAssets({version: '2', nodes: [{id: 'a', asset: source.id}, {id: 'b', asset: 'leaf-cm'}]}, {assetCatalog: catalog});
  try {
    const m = new Matrix4().fromArray(imported.report.matrix), players = ['a', 'b'].map(id => {
      const entry = built.assets.get(id), animator = createAssetAnimator(entry.root, entry.clips, {approvedNames: ['flex']});
      animator.play('flex', {atTick: 30});
      return {animator, mesh: entry.root.getObjectByName('Sheet')};
    });
    ok(players.every(player => player.mesh.isSkinnedMesh));
    let travelled = 0;
    for (const tick of [30, 45, 60, 90]) {
      for (const player of players) player.animator.sample(tick);
      built.scene.updateMatrixWorld(true);
      const world = player => player.mesh.getVertexPosition(1, new Vector3()).applyMatrix4(player.mesh.matrixWorld);
      const [plain, converted] = players.map(world);
      near(converted.toArray(), plain.clone().applyMatrix4(m).toArray());
      travelled = Math.max(travelled, plain.x);
    }
    ok(travelled >= 2.9, 'the clip really moved the vertex: ' + travelled);
  } finally { built.dispose(); }
});

test('malformed, truncated, oversized, multi-scene or mislabelled files are refused before anything is built',async()=>{
  const good = bracket(), refuse = (bytes, pattern, source = {unit: 'cm'}) => throws(() => importGlb(bytes, source), pattern);
  refuse('not bytes', /Uint8Array/);
  refuse(good.subarray(0, 12), /size/);
  refuse(new Uint8Array(64 * 1024 * 1024 + 4), /size/);
  const edit = change => { const copy = good.slice(); change(new DataView(copy.buffer)); return copy; };
  refuse(edit(view => view.setUint32(0, 0x12345678, true)), /binary glTF 2/);
  refuse(edit(view => view.setUint32(4, 1, true)), /binary glTF 2/);
  refuse(edit(view => view.setUint32(8, good.length + 4, true)), /declared length/);
  // A JSON chunk that claims more than the file holds, or more than the bound, is not read.
  refuse(edit(view => view.setUint32(12, 0x7ffffffc, true)), /JSON chunk/);
  refuse(edit(view => view.setUint32(12, good.length, true)), /JSON chunk/);
  refuse(edit(view => view.setUint32(16, 0x004e4942, true)), /JSON chunk/);
  const jsonLength = new DataView(good.buffer).getUint32(12, true);
  refuse(edit(view => view.setUint32(20 + jsonLength, 1 << 30, true)), /binary chunk/);
  refuse(edit(view => view.setUint32(24 + jsonLength, 0x12345678, true)), /binary chunk/);
  refuse(new Uint8Array([...good, 0, 0, 0, 0]), /declared length/);
  refuse(glb({asset: {version: '1.0'}, scenes: [{nodes: [0]}], nodes: [{}]}), /asset.version/);
  refuse(glb({asset: {version: '2.0'}, scenes: [{nodes: [0]}, {nodes: [0]}], nodes: [{}]}), /one scene/);
  refuse(glb({asset: {version: '2.0'}, scenes: [{nodes: [3]}], nodes: [{}]}), /scene roots/);
  refuse(glb({asset: {version: '2.0'}, scenes: [{nodes: [0, 0]}], nodes: [{}]}), /scene roots/);
  refuse(glb({asset: {version: '2.0'}, nodes: [{}]}), /one scene/);
  refuse(good, /unit must be/, {unit: 'furlong'});
  refuse(good, /up must be/, {up: 'x'});
  // What the import leaves alone is still judged at admission: an external buffer is refused there.
  const external = importGlb(glb({asset: {version: '2.0'}, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    buffers: [{byteLength: 36, uri: 'https://example.invalid/mesh.bin'}], bufferViews: [{buffer: 0, byteLength: 36}],
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}],
    meshes: [{primitives: [{attributes: {POSITION: 0}}]}]}), {unit: 'cm'});
  await rejects(createAssetCatalog([asset('external', external.bytes)]));
  // The same holds for an external image, a required extension and sizes that promise more than the file holds:
  // importing them does not launder them, admission refuses each before anything is decoded or uploaded.
  const base = {asset: {version: '2.0'}, scenes: [{nodes: [0]}], nodes: [{mesh: 0}], buffers: [{byteLength: 36}], bufferViews: [{buffer: 0, byteLength: 36}],
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [100, 20, 250]}], meshes: [{primitives: [{attributes: {POSITION: 0}}]}]};
  const floats = [...KNOWN, 0, 0, 0, 50, 0, 0];
  const cases = {
    'external image': {...base, images: [{uri: 'https://example.invalid/skin.png'}], textures: [{source: 0}],
      materials: [{pbrMetallicRoughness: {baseColorTexture: {index: 0}}}], meshes: [{primitives: [{attributes: {POSITION: 0}, material: 0}]}]},
    'required extension': {...base, extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression']},
    'accessor count bomb': {...base, accessors: [{...base.accessors[0], count: 2 ** 31 - 1}]},
    'buffer length bomb': {...base, buffers: [{byteLength: 2 ** 31 - 4}], bufferViews: [{buffer: 0, byteLength: 2 ** 31 - 4}]},
  };
  for (const [name, json] of Object.entries(cases)) {
    const converted = importGlb(glb(json, floats), {unit: 'cm', up: 'z'});
    await rejects(createAssetCatalog([asset('bad', converted.bytes)]), undefined, name);
  }
  // Control: the same base, with none of these, is admitted.
  const fine = await createAssetCatalog([asset('fine', importGlb(glb(base, floats), {unit: 'cm', up: 'z'}).bytes)]);
  deepEqual(fine.list().map(entry => entry.id), ['fine']);
});
