import assert from 'node:assert/strict';
import type {Object3D} from 'three';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createScenePickRegistry, pickSceneObject} from '@this-rs/3d/three';

const view = buildSceneV2({version: '2', camera: {kind: 'orthographic', position: [0,0,5]},
  nodes: [{id: 'interface-knob', primitive: {kind: 'box'}}]});
try {
  const items: ReadonlyMap<string, Object3D> = view.objects;
  const pointer = {clientX: 130, clientY: 75, rect: {left: 30, top: 25, width: 200, height: 100}};
  const hit = pickSceneObject(view.camera, items, pointer);
  assert.ok(hit);
  assert.equal(hit.id, 'interface-knob');
  assert.ok(hit.distance >= 0);
  assert.ok(hit.point.every(Number.isFinite));
  const knob = items.get('interface-knob');
  assert.ok(knob);
  const registry = createScenePickRegistry(view.scene);
  const release: () => boolean = registry.register('stable-knob', knob);
  assert.equal(pickSceneObject(view.camera, registry, pointer)?.id, 'stable-knob');
  assert.equal(release(), true);
  assert.equal(pickSceneObject(view.camera, registry, pointer), null);
} finally {
  view.dispose();
}
console.log('Installed strict TypeScript visual consumer: SceneV2 and picking through optional Three.js.');
