import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {noisePng} from '../../support/shared-texture-fixture.mjs';

// Two sources with a closed form, and what gltfpack 1.3.0 made of them, kept
// as text in packed-glb.json. To make them again, write each source to a file
// and run, for each of its rows, `npx gltfpack@1.3.0 -i source.glb -o out.glb`
// followed by the options of the row.
export const packed = JSON.parse(readFileSync(new URL('packed-glb.json', import.meta.url), 'utf8'));
export const packedBytes = name => new Uint8Array(Buffer.from(packed.files[name].base64, 'base64'));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** A GLB from arrays: `add(values, componentType, type)` gives an accessor index, `embed(bytes)` a buffer view. */
export function writer() {
  const accessors = [], bufferViews = [], parts = [], size = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16};
  let offset = 0;
  const embed = (data, extra = {}) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength), room = (bytes.length + 3) & ~3;
    bufferViews.push({buffer: 0, byteOffset: offset, byteLength: bytes.length, ...extra});
    parts.push(Buffer.concat([bytes, Buffer.alloc(room - bytes.length)])); offset += room;
    return bufferViews.length - 1;
  };
  const add = (values, componentType, type, extra = {}) => {
    const array = {5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array}[componentType].from(values), width = size[type];
    const bound = pick => Array.from({length: width}, (_, k) => array.reduce((best, value, i) => i % width === k ? pick(best, value) : best, array[k]));
    accessors.push({bufferView: embed(array), componentType, type, count: array.length / width, ...(width < 5 ? {min: bound((a, b) => Math.min(a, b)), max: bound((a, b) => Math.max(a, b))} : {}), ...extra});
    return accessors.length - 1;
  };
  const finish = json => container({asset: {version: '2.0'}, scene: 0, ...json, accessors, bufferViews, buffers: [{byteLength: offset}]}, Buffer.concat(parts));
  return {add, embed, finish, accessors, bufferViews};
}
export function container(json, binary) {
  const raw = Buffer.from(JSON.stringify(json)), length = (raw.length + 3) & ~3, whole = (binary.length + 3) & ~3, out = Buffer.alloc(28 + length + whole);
  [0x46546c67, 2, out.length, length, 0x4e4f534a].forEach((value, i) => out.writeUInt32LE(value, 4 * i));
  out.fill(32, 20, 20 + length); raw.copy(out, 20);
  out.writeUInt32LE(whole, 20 + length); out.writeUInt32LE(0x004e4942, 24 + length); Buffer.from(binary).copy(out, 28 + length);
  return new Uint8Array(out);
}
export function open(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), length = view.getUint32(12, true);
  return {json: JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length))), binary: bytes.subarray(28 + length)};
}

// A wave two metres wide and one deep: y = 0.2 sin(πx) cos(πz), its true normal, and a texture laid three times along it.
export const WAVE = {across: 16, along: 8, u: 3, v: 2};
export const wave = {
  height: (x, z) => .2 * Math.sin(Math.PI * x) * Math.cos(Math.PI * z),
  normal(x, z) { const a = -.2 * Math.PI * Math.cos(Math.PI * x) * Math.cos(Math.PI * z), b = .2 * Math.PI * Math.sin(Math.PI * x) * Math.sin(Math.PI * z), n = Math.hypot(a, 1, b); return [a / n, 1 / n, b / n]; },
  uv: (x, z) => [WAVE.u * x / 2, WAVE.v * z],
};
export function waveGlb() {
  const {add, embed, finish} = writer(), {across, along} = WAVE, positions = [], normals = [], uvs = [], indices = [];
  for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) {
    const x = 2 * i / across, z = j / along;
    positions.push(x, wave.height(x, z), z); normals.push(...wave.normal(x, z)); uvs.push(...wave.uv(x, z));
    if (i < across && j < along) { const a = j * (across + 1) + i, b = a + 1, c = a + across + 1, d = c + 1; indices.push(a, c, b, b, c, d); }
  }
  const attributes = {POSITION: add(positions, 5126, 'VEC3'), NORMAL: add(normals, 5126, 'VEC3'), TEXCOORD_0: add(uvs, 5126, 'VEC2')};
  return finish({scenes: [{nodes: [0]}], nodes: [{name: 'Wave', mesh: 0, translation: [0, .5, 0]}], meshes: [{primitives: [{attributes, indices: add(indices, 5123, 'SCALAR'), material: 0}]}],
    materials: [{name: 'Cloth', pbrMetallicRoughness: {baseColorTexture: {index: 0}, metallicFactor: 0}}], textures: [{source: 0}], images: [{mimeType: 'image/png', bufferView: embed(noisePng(8, 5))}]});
}

// A unit plate that breathes: its top edge rises by one metre and leans by half of one, each on its own weight.
// Weights are linear between these keys, in seconds; `Snap` holds each until the next.
export const BREATH = {times: [0, .5, 1, 2], rise: [0, 1, .25, 0], lean: [0, 0, 1, .5]};
export function breathing(t, held = false) {
  const {times} = BREATH, at = Math.min(times.length - 2, Math.max(0, times.findLastIndex(time => time <= t))), f = held ? Number(t >= times.at(-1)) : Math.min(1, Math.max(0, (t - times[at]) / (times[at + 1] - times[at])));
  const [rise, lean] = [BREATH.rise, BREATH.lean].map(keys => keys[at] + f * (keys[at + 1] - keys[at]));
  return {rise, lean, corner: [1 + .5 * lean, 1 + rise, 0]};
}
export function breathGlb(edit = () => {}) {
  const {add, finish, accessors, bufferViews} = writer(), {times, rise, lean} = BREATH;
  const attributes = {POSITION: add([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 5126, 'VEC3')}, targets = [[0, 1, 0], [.5, 0, 0]].map(top => ({POSITION: add([0, 0, 0, 0, 0, 0, ...top, ...top], 5126, 'VEC3')}));
  const indices = add([0, 1, 2, 0, 2, 3], 5123, 'SCALAR'), input = add(times, 5126, 'SCALAR'), output = add(times.flatMap((_, k) => [rise[k], lean[k]]), 5126, 'SCALAR');
  const clip = (name, interpolation) => ({name, samplers: [{input, output, interpolation}], channels: [{sampler: 0, target: {node: 0, path: 'weights'}}]});
  const json = {scenes: [{nodes: [0]}], nodes: [{name: 'Plate', mesh: 0}], materials: [{name: 'Glow', emissiveFactor: [0, 1, 0], pbrMetallicRoughness: {baseColorFactor: [0, 0, 0, 1], metallicFactor: 0}}],
    meshes: [{weights: [0, 0], extras: {targetNames: ['rise', 'lean']}, primitives: [{attributes, targets, indices, material: 0}]}], animations: [clip('Breathe', 'LINEAR'), clip('Snap', 'STEP')]};
  edit(json, {accessors, bufferViews, add});
  return finish(json);
}
