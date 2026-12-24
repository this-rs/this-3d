import test from 'node:test';
import {deepEqual, equal, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mountGpuOptics, unrenderedByGpuOptics, validateGpuOpticsScene} from '@this-rs/3d/optics/gpu';
import {prepareSceneAssets} from '@this-rs/3d/scene-v2';
import {catalogue} from '../examples/same-picture/generate.mjs';
import {frames} from '../examples/same-picture/scenes.mjs';

const demo = JSON.parse(await readFile(new URL('../examples/optics/scene.json', import.meta.url)));
const lens = {id: 'lens', material: 'glass', primitive: {kind: 'sphere'}};
const source = {version: '2', nodes: [lens], materials: [{id: 'glass', transmission: 1, ior: 1.52}]};

test('GPU optics accepts a detached snapshot of whatever the tracer draws', async () => {
  const snap = validateGpuOpticsScene(demo);
  deepEqual(snap, demo);
  snap.nodes[0].position[0] = .09;
  snap.materials[0].ior = 2.11;
  equal(demo.nodes[0].position[0], 0);
  equal(demo.materials[0].ior, 1.52);
  deepEqual(validateGpuOpticsScene(snap), snap);
  // Every solid lets light through but a sheet, one in another or not; meshes, textures, veils and skies are drawn.
  for (const kind of ['sphere', 'box', 'cylinder', 'capsule', 'arrow']) {
    const scene = {...source, nodes: [{...lens, primitive: {kind}, rotation: [25, 90, 0], scale: [1, 2, 1.1]}, {...lens, id: 'within', scale: .2}, {id: 'floor', primitive: {kind: 'plane'}}]};
    deepEqual(validateGpuOpticsScene(scene), scene);
  }
  const assets = await prepareSceneAssets(await catalogue());
  for (const {name, scene} of frames()) { deepEqual(validateGpuOpticsScene(scene, {assets}), scene, name); deepEqual(unrenderedByGpuOptics(scene), [], name); }
  // What a node shows is said by its catalogue, and by nothing else.
  const byReference = frames().find(({name}) => name === 'asset-several').scene;
  throws(() => validateGpuOpticsScene(byReference), /asset/);
  assets.dispose();
  throws(() => mountGpuOptics(null), /canvas/);
});

test('what it would draw otherwise is refused, and what it leaves out is told by its path', () => {
  const reject = (change, error) => throws(() => validateGpuOpticsScene({...source, ...change}), error);
  for (const kind of ['plane', 'quad']) reject({nodes: [{...lens, primitive: {kind}}]}, /closed primitive: node lens/);
  const lamp = {kind: 'directional', direction: [0, -1, 0], castsShadow: true};
  reject({lights: [{...lamp, shadow: {caustics: true}}]}, /shadow\.caustics/);
  equal(validateGpuOpticsScene({...source, lights: [{...lamp, shadow: {caustics: false}}]}).lights.length, 1);
  reject({materials: [{id: 'glass', transmission: 1, ior: NaN}]}, /ior/);
  const more = {...source, nodes: [{...lens, label: 'Lens'}], lights: [{kind: 'ambient'}, {...lamp, shadow: {softness: 2}}], post: {bloom: {}, vignette: {}},
    effects: [{id: 'a', kind: 'particles', rate: 10, lifetime: 1}, {id: 'b', kind: 'billboards', text: 'away', enabled: false}, {id: 'c', kind: 'billboards', text: 'here'}]};
  validateGpuOpticsScene(more);
  const skipped = 'accepted by the format, not rendered by this path';
  deepEqual(unrenderedByGpuOptics(more), ['effects[2].text', 'nodes.lens.label'].map(path => `${path}: ${skipped}`));
});
