import {createHash} from 'node:crypto';
import {crc32, deflateSync} from 'node:zlib';

// Original synthetic data: square RGB noise PNGs and quads that embed them.
/** A valid `side`×`side` PNG of seeded noise, large enough that sharing it is measurable. */
export function noisePng(side, seed) {
  const row = 1 + side * 3, raw = Buffer.alloc(side * row);
  let state = seed >>> 0;
  for (let i = 0; i < raw.length; i++) {
    if (i % row === 0) continue; // filter type 0
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    raw[i] = state >>> 24;
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * A `width`×1 m quad whose material uses the given PNGs: base colour, then
 * emissive. With `alias`, a second image entry names the first image's bytes.
 */
export function texturedQuad(id, {width = 1, pngs, alias = false}) {
  const views = [], sections = [];
  let size = 0;
  const view = bytes => {
    views.push({buffer: 0, byteOffset: size, byteLength: bytes.length});
    const padded = Buffer.alloc((bytes.length + 3) & ~3);
    bytes.copy(padded);
    sections.push(padded);
    size += padded.length;
    return views.length - 1;
  };
  const floats = values => Buffer.from(new Float32Array(values).buffer);
  // Images sit between the geometry views, so bytes remain on both sides of them.
  const position = view(floats([0, 0, 0, width, 0, 0, 0, 1, 0, width, 1, 0]));
  const images = pngs.map(png => ({bufferView: view(png), mimeType: 'image/png'}));
  const uv = view(floats([0, 0, 1, 0, 0, 1, 1, 1]));
  const index = view(Buffer.from(new Uint16Array([0, 1, 2, 1, 3, 2]).buffer));
  if (alias) images.push({...images[0]});
  const material = {pbrMetallicRoughness: {baseColorTexture: {index: 0}}};
  if (images.length > 1) Object.assign(material, {emissiveTexture: {index: 1}, emissiveFactor: [1, 1, 1]});
  const doc = {asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    meshes: [{primitives: [{attributes: {POSITION: 0, TEXCOORD_0: 1}, indices: 2, material: 0}]}],
    materials: [material], textures: images.map((_, source) => ({source})), images,
    accessors: [
      {bufferView: position, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [width, 1, 0]},
      {bufferView: uv, componentType: 5126, count: 4, type: 'VEC2'},
      {bufferView: index, componentType: 5123, count: 6, type: 'SCALAR'}],
    bufferViews: views, buffers: [{byteLength: size}]};
  const json = Buffer.from(JSON.stringify(doc)), jsonLength = (json.length + 3) & ~3;
  const bytes = Buffer.alloc(28 + jsonLength + size);
  bytes.writeUInt32LE(0x46546c67, 0);
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(jsonLength, 12);
  bytes.writeUInt32LE(0x4e4f534a, 16);
  bytes.fill(32, 20, 20 + jsonLength);
  json.copy(bytes, 20);
  bytes.writeUInt32LE(size, 20 + jsonLength);
  bytes.writeUInt32LE(0x004e4942, 24 + jsonLength);
  Buffer.concat(sections).copy(bytes, 28 + jsonLength);
  return {id, bytes, sha256: createHash('sha256').update(bytes).digest('hex'),
    license: 'CC0-1.0', provenance: 'Original synthetic textured quad'};
}

/**
 * Four assets over two textures: `planks` is used by crate, barrel and sign,
 * `glow` by lamp and sign. Each of the four levels shows exactly one asset.
 */
export function sharedTextureFixture({planks = noisePng(48, 1), glow = noisePng(33, 2), crateWidth = 1} = {}) {
  const level = (id, asset) => ({id, document: {format: 'this.world/1',
    scene: {version: '2', nodes: [{id: asset, asset}]}}});
  return {planks, glow,
    assets: [texturedQuad('crate', {width: crateWidth, pngs: [planks]}), texturedQuad('barrel', {width: 2, pngs: [planks]}),
      texturedQuad('lamp', {width: 3, pngs: [glow]}), texturedQuad('sign', {width: 4, pngs: [glow, planks]})],
    levels: [level('yard', 'crate'), level('cellar', 'barrel'), level('street', 'lamp'), level('plaza', 'sign')]};
}
