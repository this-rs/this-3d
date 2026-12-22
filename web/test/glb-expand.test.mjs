import test from 'node:test';
import {deepEqual, equal, notEqual, ok, rejects} from 'node:assert/strict';
import {Matrix3, Matrix4, Quaternion, Vector3} from 'three';
import {MeshoptEncoder} from 'meshoptimizer/encoder';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {MeshoptDecoder as reference} from '../node_modules/meshoptimizer/meshopt_decoder_reference.js';
import {createAssetCatalog, POSITION_MORPH_PROFILE} from '@this-rs/3d/assets';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {GLB_EXPAND_FORMAT, GLB_EXPANDED, expandGlb} from '@this-rs/3d/glb-expand';
import {importGlb} from '@this-rs/3d/glb-import';
import {cookLevelPack, loadPackedLevel, POSITION_MORPH_LEVEL_PACK_FORMAT} from '@this-rs/3d/level-pack';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {WAVE, breathGlb, breathing, container, open, packed, packedBytes, sha256, wave, waveGlb} from './fixtures/packed-glb.mjs';
import {leafAsset} from './fixtures/rig-glb.mjs';

const EXT = 'EXT_meshopt_compression', KHR = 'KHR_meshopt_compression', QUANTIZED = 'KHR_mesh_quantization', STRETCH = 'KHR_texture_transform';
const asset = (id, bytes) => ({id, bytes, sha256: sha256(bytes), license: 'CC0-1.0', provenance: 'Original synthetic asset, packed by ' + packed.tool});
Object.assign(globalThis, {self: globalThis, createImageBitmap: async () => ({width: 8, height: 8, close() {}})});

/** The one mesh of an asset, mounted by the engine from a pack that was cooked and read back. */
async function mounted(bytes, work, {format, profile} = {}) {
  const assetCatalog = await createAssetCatalog([asset('part', bytes)], {}, profile), document = {format: 'this.world/1', scene: {version: '2', nodes: [{id: 'part', asset: 'part'}]}};
  const level = await loadPackedLevel(await cookLevelPack([{id: 'only', document}], {assetCatalog, format}), 'only', {format});
  const built = await buildSceneV2WithAssets(level.document.scene, {assetCatalog: level.assetCatalog});
  try {
    const {root, clips} = built.assets.get('part'); let mesh;
    built.scene.updateMatrixWorld(true);
    root.traverse(object => { if (object.isMesh) mesh = object; });
    return await work({root, clips, mesh, scene: built.scene});
  } finally { built.dispose(); }
}

test('a wave packed by gltfpack is the wave again: every vertex, normal, coordinate and triangle, against its formula', async t => {
  await rejects(createAssetCatalog([asset('raw', packedBytes('wave-cc'))]), /extensions are not supported/, 'as it is, admission refuses it');
  equal(sha256(waveGlb()), packed.files['wave-cc'].sourceSha256, 'the packed file comes from the source written here');
  // Half a step of what the tool rounds to: 14 bits over two metres; two octahedral numbers of 8 bits for a normal, at most
  // √3 long each, then its three components; 12 bits over the range of a coordinate. As floats, 16 bits, 8 and 15.
  const degree = Math.PI / 180, small = [1 / 16383, (Math.sqrt(6) + Math.sqrt(3)) / 254 / degree, 1.5 / 4095];
  const bounds = {'wave-cc': small, 'wave-cz': small, 'wave-float': [1 / 65535, 2 ** -8 / degree, 1.5 / 16383]};
  for (const [name, [step, degrees, stretch]] of Object.entries(bounds)) {
    const bytes = packedBytes(name), out = await expandGlb(bytes), {json} = open(out.bytes), was = open(bytes).json;
    deepEqual([out.report.format, out.report.changed, out.report.streams], [GLB_EXPAND_FORMAT, true, 4]);
    deepEqual(out.report.removed, GLB_EXPANDED.filter(extension => was.extensionsUsed.includes(extension)));
    ok(!/extensions|KHR_|EXT_/.test(JSON.stringify({...json, extras: undefined})), 'nothing of the packing is left');
    equal(json.materials[0].name, was.materials[0].name);
    const worst = {position: 0, normal: 0, uv: 0}, {across, along} = WAVE, seen = new Set(), key = (i, j) => j * (across + 1) + i;
    await mounted(out.bytes, ({mesh}) => {
      const {position, normal, uv} = mesh.geometry.attributes, turn = new Matrix3().getNormalMatrix(mesh.matrixWorld), at = new Vector3(), cells = [];
      equal(position.count, (across + 1) * (along + 1));
      for (let k = 0; k < position.count; k++) {
        at.fromBufferAttribute(position, k).applyMatrix4(mesh.matrixWorld);
        const i = Math.round(at.x * across / 2), j = Math.round(at.z * along), x = 2 * i / across, z = j / along;
        cells.push(key(i, j)); seen.add(key(i, j));
        // The node of the source stands half a metre up.
        worst.position = Math.max(worst.position, Math.abs(at.x - x), Math.abs(at.y - .5 - wave.height(x, z)), Math.abs(at.z - z));
        const n = at.fromBufferAttribute(normal, k).applyMatrix3(turn).normalize();
        worst.normal = Math.max(worst.normal, n.angleTo(new Vector3(...wave.normal(x, z))) * 180 / Math.PI);
        wave.uv(x, z).forEach((value, axis) => { worst.uv = Math.max(worst.uv, Math.abs(value - uv.getComponent(k, axis))); });
      }
      const index = mesh.geometry.index, turned = triangle => { const first = triangle.indexOf(Math.min(...triangle)); return [0, 1, 2].map(k => triangle[(first + k) % 3]).join(); };
      const triangles = new Set(); for (let k = 0; k < index.count; k += 3) triangles.add(turned([0, 1, 2].map(corner => cells[index.getX(k + corner)])));
      const expected = new Set(); for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) { const a = key(i, j), b = a + 1, c = key(i, j + 1), d = c + 1; expected.add(turned([a, c, b])); expected.add(turned([b, c, d])); }
      deepEqual(triangles, expected, 'the same triangles, wound the same way');
    });
    equal(seen.size, (across + 1) * (along + 1), 'each point of the grid, once');
    t.diagnostic(`${name}: ${JSON.stringify(worst)}`);
    // And 32-bit floats on top.
    ok([[worst.position, step], [worst.normal, degrees], [worst.uv, stretch]].every(([value, bound]) => value <= bound + 1e-6), `${name}: ${JSON.stringify(worst)}`);
  }
});

test('what was packed with a skin, morphs and clips moves as its formulas say, tick by tick, through the pack', async () => {
  const profile = POSITION_MORPH_PROFILE, format = POSITION_MORPH_LEVEL_PACK_FORMAT;
  const near = (actual, expected, tolerance, message) => ok(actual.every((value, k) => Math.abs(value - expected[k]) <= tolerance), `${message}: ${actual} for ${expected}`);
  const breath = await expandGlb(packedBytes('breath-cc')), leaf = await expandGlb(packedBytes('leaf-cc'));
  await mounted(breath.bytes, ({root, clips, mesh, scene}) => {
    const animator = createAssetAnimator(root, clips, {approvedNames: ['Breathe', 'Snap']}), at = new Vector3();
    // The corner that both targets move is the one farthest from the origin.
    const corner = () => { scene.updateMatrixWorld(true); return [0, 1, 2, 3].map(k => mesh.getVertexPosition(k, at).applyMatrix4(mesh.matrixWorld).toArray()).sort((a, b) => Math.hypot(...b) - Math.hypot(...a))[0]; };
    // Weights are rounded to 8 bits, positions to 14 over three metres.
    for (const [clip, held] of [['Breathe', false], ['Snap', true]]) {
      animator.play(clip, {atTick: 0});
      for (const tick of [0, 7, 15, 29, 30, 45, 60, 77, 90, 113]) { animator.sample(tick); near(corner(), breathing(tick / 60, held).corner, 1 / 255 + 3 / 16383, `${clip} at ${tick}`); }
    }
  }, {profile, format});
  await mounted(leaf.bytes, ({root, clips, mesh, scene}) => {
    ok(mesh.isSkinnedMesh);
    const animator = createAssetAnimator(root, clips, {approvedNames: ['flex']}), at = new Vector3();
    animator.play('flex', {atTick: 0});
    for (const tick of [0, 12, 30, 48, 59]) {
      animator.sample(tick); scene.updateMatrixWorld(true);
      const points = [0, 1, 2].map(k => mesh.getVertexPosition(k, at).applyMatrix4(mesh.matrixWorld).toArray()), t = tick / 60;
      // The joint slides by two metres and the target lifts by two: a bone and a weight, on the same vertex.
      near(points.sort((a, b) => b[0] - a[0])[0], [1 + 2 * t, 0, 2 * t], 2 / 255 + 4 / 16383, `flex at ${tick}`);
    }
  }, {profile, format});
});

/** A mesh whose every view is a stream: each mode, each filter, both widths of index. */
async function everyStream(codec, {edit = () => {}} = {}) {
  await MeshoptEncoder.ready;
  const encoder = MeshoptEncoder, n = 5, points = [], accessors = [], bufferViews = [], parts = []; let size = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) points.push([i / 4, wave.height(i / 4, j / 4), j / 4]);
  const put = (bytes, stride, count, accessor, extra = {}) => {
    const stream = encoder.encodeGltfBuffer(bytes, count, stride, extra.mode ?? 'ATTRIBUTES', codec === EXT ? 0 : 1);
    bufferViews.push({buffer: 1, byteOffset: 0, byteLength: count * stride, ...(extra.vertex === false || extra.mode ? {} : {byteStride: stride}), extensions: {[codec]: {buffer: 0, byteOffset: size, byteLength: stream.length, byteStride: stride, count, mode: extra.mode ?? 'ATTRIBUTES', ...(extra.filter ? {filter: extra.filter} : {})}}});
    parts.push([size, stream]); size += (stream.length + 3) & ~3;
    accessors.push({bufferView: bufferViews.length - 1, count, ...accessor});
    return accessors.length - 1;
  };
  const raw = array => new Uint8Array(array.buffer), flat = (rows, width) => Float32Array.from(rows.flatMap(row => Array.from({length: width}, (_, k) => row[k] ?? 0)));
  const normals = points.map(([x, , z]) => wave.normal(x, z)), tangents = normals.map(([a, b]) => { const s = Math.hypot(a, b); return [b / s, -a / s, 0, 1]; }), paints = points.map(([x, , z]) => [x, z, 1 - x, 1]);
  const times = [0, .25, .5, .75, 1], turns = times.map(t => [0, Math.sin(Math.PI * t), 0, Math.cos(Math.PI * t)]);
  const attributes = {
    POSITION: put(encoder.encodeFilterExp(flat(points, 3), points.length, 12, 20), 12, points.length, {componentType: 5126, type: 'VEC3', min: [0, -.2, 0], max: [1, .2, 1]}, {filter: 'EXPONENTIAL'}),
    NORMAL: put(encoder.encodeFilterOct(flat(normals, 4), points.length, 8, 14), 8, points.length, {componentType: 5122, normalized: true, type: 'VEC3'}, {filter: 'OCTAHEDRAL'}),
    TANGENT: put(encoder.encodeFilterOct(flat(tangents, 4), points.length, 4, 8), 4, points.length, {componentType: 5120, normalized: true, type: 'VEC4'}, {filter: 'OCTAHEDRAL'}),
    TEXCOORD_0: put(raw(Uint16Array.from(points.flatMap(([x, , z]) => [Math.round(x * 4000), Math.round(z * 4000)]))), 4, points.length, {componentType: 5123, type: 'VEC2'}),
    COLOR_0: codec === KHR ? put(encoder.encodeFilterColor(flat(paints, 4), points.length, 4, 8), 4, points.length, {componentType: 5121, normalized: true, type: 'VEC4'}, {filter: 'COLOR'})
      : put(raw(flat(paints, 4)), 16, points.length, {componentType: 5126, type: 'VEC4'}),
  };
  const indices = []; for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; indices.push(a, c, b, b, c, d); }
  const wide = put(raw(Uint32Array.from(indices)), 4, indices.length, {componentType: 5125, type: 'SCALAR'}, {mode: 'TRIANGLES'}), narrow = put(raw(Uint16Array.from(indices)), 2, indices.length, {componentType: 5123, type: 'SCALAR'}, {mode: 'TRIANGLES'});
  const wideOrder = put(raw(Uint32Array.from(indices)), 4, indices.length, {componentType: 5125, type: 'SCALAR'}, {mode: 'INDICES'}), order = put(raw(Uint16Array.from(indices)), 2, indices.length, {componentType: 5123, type: 'SCALAR'}, {mode: 'INDICES'});
  const input = put(raw(Float32Array.from(times)), 4, times.length, {componentType: 5126, type: 'SCALAR', min: [0], max: [1]}, {vertex: false}), output = put(encoder.encodeFilterQuat(flat(turns, 4), times.length, 8, 16), 8, times.length, {componentType: 5122, normalized: true, type: 'VEC4'}, {filter: 'QUATERNION', vertex: false});
  const stretched = {index: 0, extensions: {[STRETCH]: {offset: [.5, -1], scale: [1 / 4000, 1 / 2000]}}};
  const json = {asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{name: 'Turning', mesh: 0}], extensionsUsed: [codec, QUANTIZED, STRETCH], extensionsRequired: [codec, QUANTIZED],
    materials: [{pbrMetallicRoughness: {baseColorTexture: stretched, metallicRoughnessTexture: structuredClone(stretched)}, normalTexture: structuredClone(stretched)}], textures: [{source: 0}], images: [],
    meshes: [{primitives: [wide, narrow, wideOrder, order].map(index => ({attributes: {...attributes}, indices: index, material: 0}))}],
    animations: [{name: 'Turn', samplers: [{input, output}], channels: [{sampler: 0, target: {node: 0, path: 'rotation'}}]}], accessors, bufferViews};
  // One view is left as it is: the picture.
  const png = open(waveGlb()), view = png.json.bufferViews[png.json.images[0].bufferView];
  parts.push([size, png.binary.subarray(view.byteOffset, view.byteOffset + view.byteLength)]); bufferViews.push({buffer: 0, byteOffset: size, byteLength: view.byteLength}); json.images.push({mimeType: 'image/png', bufferView: bufferViews.length - 1}); size += (view.byteLength + 3) & ~3;
  json.buffers = [{byteLength: size}, {byteLength: 4096, extensions: {[codec]: {fallback: true}}}];
  const binary = new Uint8Array(size); for (const [offset, data] of parts) binary.set(data, offset);
  edit(json, binary);
  return {bytes: container(json, binary), points, normals, tangents, paints, indices, turns, json};
}
const component = {5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array}, widths = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4};
function values(bytes, index) {
  const {json, binary} = open(bytes), accessor = json.accessors[index], view = json.bufferViews[accessor.bufferView], Type = component[accessor.componentType], width = widths[accessor.type], stride = view.byteStride ?? width * Type.BYTES_PER_ELEMENT;
  return Array.from({length: accessor.count}, (_, k) => { const from = view.byteOffset + (accessor.byteOffset ?? 0) + k * stride; return [...new Type(binary.slice(from, from + width * Type.BYTES_PER_ELEMENT).buffer)]; });
}

test('every mode, every filter and both widths of index: the numbers that went in, and the same from a decoder of another hand', async () => {
  for (const codec of [EXT, KHR]) {
    const source = await everyStream(codec), {bytes, report} = await expandGlb(source.bytes), {json} = open(bytes);
    deepEqual([report.streams, report.removed], [11, [codec, QUANTIZED, STRETCH]]);
    const close = (rows, expected, tolerance, message) => rows.forEach((row, k) => row.forEach((value, i) => ok(Math.abs(value - expected[k][i]) <= tolerance, `${codec} ${message} ${k}: ${row} for ${expected[k]}`)));
    for (const [p, primitive] of json.meshes[0].primitives.entries()) {
      const read = name => values(bytes, primitive.attributes[name]);
      close(read('POSITION'), source.points, 1e-6, 'position');
      close(read('NORMAL'), source.normals, 2e-4, 'normal');
      close(read('TANGENT'), source.tangents, 1.2e-2, 'tangent');
      close(read('TEXCOORD_0'), source.points.map(([x, , z]) => [.5 + x, -1 + 2 * z]), 1e-6, 'coordinate, stretched by the material');
      close(read('COLOR_0').map(row => codec === KHR ? row.map(value => value / 255) : row), source.paints, 6e-3, 'colour');
      ok([...read('NORMAL'), ...read('TANGENT').map(row => row.slice(0, 3))].every(row => Math.abs(Math.hypot(...row) - 1) < 1e-6), 'directions have their length back');
      ok(read('TANGENT').every(row => row[3] === 1), 'and a tangent its side');
      for (const name of ['POSITION', 'NORMAL', 'TANGENT', 'TEXCOORD_0']) equal(json.accessors[primitive.attributes[name]].componentType, 5126);
      // A triangle may come out starting from another of its corners, never wound the other way; a sequence comes out as it went in.
      const index = values(bytes, primitive.indices).flat();
      if (p < 2) for (let k = 0; k < index.length; k += 3) ok([0, 1, 2].some(turn => [0, 1, 2].every(c => index[k + (c + turn) % 3] === source.indices[k + c])), 'triangle ' + k / 3); else deepEqual(index, source.indices);
    }
    // A rotation is told with either sign: the filter keeps the one whose largest number is positive.
    close(values(bytes, json.animations[0].samplers[0].output).map((row, k) => row.map(value => value * Math.sign(row.reduce((sum, each, i) => sum + each * source.turns[k][i], 0)))), source.turns, 1e-4, 'rotation');
    // The reference decoder of the format, written apart from the one Three ships, gives the same file but for roundings.
    const again = (await expandGlb(source.bytes, {decoder: reference})).bytes, second = open(again).json;
    deepEqual(second.accessors.map(({min, max, ...rest}) => rest), json.accessors.map(({min, max, ...rest}) => rest));
    for (let index = 0; index < json.accessors.length; index++) {
      const slack = json.accessors[index].componentType === 5126 ? 1.2e-2 : codec === KHR && json.accessors[index].type === 'VEC4' ? 1 : 0;
      values(bytes, index).forEach((row, k) => row.forEach((value, i) => ok(Math.abs(value - values(again, index)[k][i]) <= slack, `${codec} accessor ${index}`)));
    }
    // It is admitted, mounted, and turns: a quarter of a second is an eighth of a turn about the vertical.
    await mounted(bytes, ({root, clips, scene}) => {
      const animator = createAssetAnimator(root, clips, {approvedNames: ['Turn']}), turned = new Quaternion();
      animator.play('Turn', {atTick: 0}); animator.sample(15); scene.updateMatrixWorld(true);
      root.getObjectByName('Turning').getWorldQuaternion(turned);
      ok(turned.angleTo(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)) < 2e-4);
    });
  }
});

test('the result says which bytes it came from, is the same each time, and a file that is not packed is left alone', async () => {
  const bytes = packedBytes('wave-cc'), one = await expandGlb(bytes), two = await expandGlb(bytes);
  deepEqual(one.bytes, two.bytes);
  deepEqual(open(one.bytes).json.extras['this.expand'], {format: GLB_EXPAND_FORMAT, removed: [EXT, QUANTIZED, STRETCH], sha256: sha256(bytes)});
  const again = await expandGlb(one.bytes);
  ok(again.bytes === one.bytes && again.report.changed === false, 'nothing is left to expand');
  const plain = waveGlb();
  ok((await expandGlb(plain)).bytes === plain);
  // It then goes through the import like any other, and keeps both marks: here a file drawn in feet.
  const imported = importGlb(one.bytes, {unit: 'ft'});
  deepEqual(Object.keys(open(imported.bytes).json.extras), ['this.expand', 'this.import']);
  await mounted(imported.bytes, ({mesh}) => { mesh.geometry.computeBoundingBox(); ok(Math.abs(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld).max.x - 2 * .3048) < 1e-4); });
  // What the packing does not touch is still judged at admission.
  const {json, binary} = open(bytes), foreign = await expandGlb(container({...json, extensionsUsed: [...json.extensionsUsed, 'KHR_materials_unlit'], materials: [{...json.materials[0], extensions: {KHR_materials_unlit: {}}}]}, binary));
  deepEqual(open(foreign.bytes).json.extensionsUsed, ['KHR_materials_unlit']);
  await rejects(createAssetCatalog([asset('foreign', foreign.bytes)]), /extensions are not supported/);
});

test('what a file promises is held to the budget before anything is decoded', async () => {
  let calls = 0;
  const decoder = {ready: Promise.resolve(), decodeGltfBuffer(...args) { calls++; return MeshoptDecoder.decodeGltfBuffer(...args); }};
  const refused = async (edit, pattern, options = {}, codec = EXT) => { calls = 0; const {bytes} = await everyStream(codec, {edit}); await rejects(expandGlb(bytes, {decoder, ...options}), error => error instanceof TypeError && error.message.startsWith('GLB expand: ') && pattern.test(error.message)); equal(calls, 0, 'nothing was decoded: ' + pattern); };
  const stream = (k, change, codec = EXT) => json => { const view = json.bufferViews[k]; Object.assign(view.extensions[codec], change); if (change.count || change.byteStride) view.byteLength = view.extensions[codec].count * view.extensions[codec].byteStride; };
  await refused(stream(0, {count: 2 ** 31 - 1}), /buffer view 0: unknown layout/);
  await refused(stream(0, {count: 5 << 20}), /expands to more than 50331648 bytes/);
  // Streams that are each within the budget, and not together.
  await refused(json => { for (const k of [0, 1, 2]) stream(k, {count: 2 << 20})(json); json.bufferViews[1].byteLength = 16 << 20; json.bufferViews[2].byteLength = 8 << 20; stream(3, {count: 2 << 20})(json); }, /expands to more than/);
  const {bytes} = await everyStream(EXT), total = open(bytes).json.bufferViews.reduce((sum, view) => sum + view.byteLength, 0);
  await refused(() => {}, new RegExp(`more than ${total - 1} bytes`), {decodedBytes: total - 1});
  await rejects(expandGlb(bytes, {decodedBytes: total}), /expands to more than/, 'the floats written instead of small integers count too');
  await expandGlb(bytes, {decodedBytes: total + 2000});
  for (const decodedBytes of [0, 1.5, 2 ** 40]) await rejects(expandGlb(bytes, {decodedBytes}), /decodedBytes must be/);
  // A layout the codec does not have, a stream that is not in the file, a size that is not the one of the stream.
  for (const change of [{byteStride: 5}, {byteStride: 0}, {byteStride: 260}, {count: 0}, {count: 2.5}, {mode: 'SPARSE'}, {mode: 'constructor'}, {filter: 'WAVELET'}]) await refused(stream(0, change), /buffer view 0: unknown layout/);
  await refused(stream(5, {count: 95}), /buffer view 5: unknown layout/);
  await refused(stream(5, {filter: 'EXPONENTIAL'}), /unknown layout/);
  await refused(stream(3, {filter: 'QUATERNION'}), /unknown layout/);
  await refused(stream(3, {filter: 'COLOR'}), /unknown layout/);
  await refused(json => { json.bufferViews[0].byteLength -= 4; }, /buffer view 0 does not have the size/);
  for (const change of [{byteOffset: -4}, {byteOffset: 1 << 20}, {byteLength: 1 << 20}, {byteLength: 0}, {buffer: 1}]) await refused(json => { Object.assign(json.bufferViews[0].extensions[EXT], change); }, /buffer view 0 outside the file/);
  await refused(json => { delete json.bufferViews[0].extensions; }, /buffer view 0 outside the file/);
  await refused(json => { json.bufferViews[0].extensions.VENDOR_more = {}; }, /unknown extension/);
  await refused(json => { json.buffers[0].uri = 'https://example.invalid/mesh.bin'; }, /first buffer/);
  await refused(json => { json.buffers[0].byteLength = 1 << 30; }, /first buffer/);
  await refused(json => { json.bufferViews = 'all'; }, /buffer views/);
  await refused(json => { json.extras = []; }, /extras/);
});

test('a broken stream, an accessor past its view and a transform that vertices cannot hold are refused, and no bytes come back', async () => {
  const refused = async (edit, pattern) => rejects(everyStream(EXT, {edit}).then(({bytes}) => expandGlb(bytes)), error => error instanceof TypeError && error.message.startsWith('GLB expand: ') && pattern.test(error.message));
  await refused((json, binary) => { binary[0] ^= 0xff; }, /buffer view 0: Malformed/);
  await refused((json, binary) => { const {byteOffset, byteLength} = json.bufferViews[5].extensions[EXT]; binary.fill(0xff, byteOffset + 1, byteOffset + byteLength); }, /buffer view 5: Malformed/);
  await refused(json => { json.bufferViews[1].extensions[EXT].byteLength -= 8; }, /buffer view 1: Malformed/);
  for (const change of [{count: 26}, {byteOffset: 4}, {count: 2 ** 31 - 1}, {componentType: 5121}, {type: 'VEC4', count: 26}, {sparse: {count: 1}}, {componentType: 5125}, {type: 'MAT4'}]) await refused(json => { Object.assign(json.accessors[1], change); if (change.byteOffset) json.accessors[1].type = 'VEC4'; if (change.componentType === 5121) json.accessors[1].count = 1000; }, /accessor (outside its view|component|type)/);
  await refused(json => { json.accessors[1].bufferView = 40; }, /accessor view/);
  await refused(json => { json.meshes[0].primitives[0].attributes.NORMAL = 40; }, /accessor index/);
  await refused(json => { json.meshes[0].primitives[0].indices = -1; }, /accessor index/);
  await refused(json => { json.meshes[0].primitives[0].material = 7; }, /material/);
  await refused(json => { json.materials[0].normalTexture.extensions[STRETCH].rotation = .1; }, /turned or malformed/);
  await refused(json => { json.materials[0].normalTexture.extensions[STRETCH].scale = [1]; }, /turned or malformed/);
  await refused(json => { json.materials[0].normalTexture.extensions[STRETCH].offset = [0, 0]; }, /in two ways/);
  // Any one byte of a packed file changed: an answer all the same, a refusal in words or a file that admission judges.
  const bytes = packedBytes('leaf-cc'), {binary} = open(bytes), from = bytes.length - binary.length; let refusals = 0;
  for (let k = 0; k < binary.length; k++) {
    const copy = bytes.slice(); copy[from + k] ^= 1 << k % 8;
    try { const out = await expandGlb(copy); await createAssetCatalog([asset('part', out.bytes)], {}, POSITION_MORPH_PROFILE); } catch (error) { ok(error instanceof TypeError && /^GLB( expand)?: /.test(error.message), `${k}: ${error.stack}`); refusals++; }
  }
  // The codec has no checksum: a changed number is another number, and it is the approved digest that tells it.
  ok(refusals > 20 && refusals < binary.length, `${refusals} of ${binary.length} refused`);
});
