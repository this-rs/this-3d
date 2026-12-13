import {createHash} from 'node:crypto';

// An original, redistributable triangle and three tiny authored levels.
function triangle(id, width) {
  const draft = {asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}],
    nodes: [{mesh: 0}], buffers: [{byteLength: 36}], bufferViews: [{buffer: 0, byteLength: 36}],
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [width, 1, 0]}],
    meshes: [{primitives: [{attributes: {POSITION: 0}}]}]};
  const raw = Buffer.from(JSON.stringify(draft)), length = (raw.length + 3) & ~3;
  const bytes = Buffer.alloc(28 + length + 36);
  bytes.writeUInt32LE(0x46546c67, 0);
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(length, 12);
  bytes.writeUInt32LE(0x4e4f534a, 16);
  bytes.fill(32, 20, 20 + length);
  raw.copy(bytes, 20);
  bytes.writeUInt32LE(36, 20 + length);
  bytes.writeUInt32LE(0x004e4942, 24 + length);
  [0, 0, 0, width, 0, 0, 0, 1, 0].forEach((value, i) => bytes.writeFloatLE(value, 28 + length + 4 * i));
  return {id, bytes, sha256: createHash('sha256').update(bytes).digest('hex'),
    license: 'CC0-1.0', provenance: 'Original synthetic level-pack triangle'};
}

export function levelPackFixture(width = 1, unusedWidth = 2) {
  return {assets: [triangle('marker', width), triangle('unused', unusedWidth)],
    levels: [
      {id: 'training-yard', document: {format: 'this.world/1', scene: {version: '2', title: 'Training yard',
        nodes: [{id: 'beacon', position: [1, 0, 0], asset: 'marker'},
          {id: 'ball', position: [0, 2, 0], primitive: {kind: 'sphere'}}]},
      simulation: {bodies: [{id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius: .25}}]}}},
      {id: 'relay', document: {format: 'this.world/1', scene: {version: '2',
        nodes: [{id: 'relay', asset: 'marker'}]}}},
      {id: 'empty-lane', document: {format: 'this.world/1', scene: {version: '2',
        nodes: [{id: 'stone', position: [-0, 0, 0], primitive: {kind: 'box'}}]}}},
    ]};
}
