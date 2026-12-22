import assert from 'node:assert/strict';
import {captureOpticsScene, mountThreeOptics} from '@this-rs/3d/optics/three';
import {validateGpuOpticsScene} from '@this-rs/3d/optics/gpu';
import type {Object3D} from 'three';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {sampleCinematic} from '@this-rs/3d/cinematic';
import {createCinematicBinding, type CinematicThreeState} from '@this-rs/3d/cinematic/three';
import {createScenePickRegistry, pickSceneObject, projectScenePoint, rayFromClientPoint, type SceneProjection, type SceneClientRay} from '@this-rs/3d/three';

const model=validateGpuOpticsScene({version:'2', nodes:[{id:'bead',primitive:{kind:'sphere'}}]});
const qualityView=buildSceneV2(model,{quality:'high'});
try {
  assert.deepEqual(captureOpticsScene(qualityView,model),model);
  assert.equal(typeof mountThreeOptics,'function');
} finally { qualityView.dispose(); }

const view = buildSceneV2({version: '2', camera: {kind: 'orthographic', position: [0,0,5]},
  nodes: [{id: 'interface-knob', primitive: {kind: 'box'}}]});
try {
  const items: ReadonlyMap<string, Object3D> = view.objects;
  const pointer = {clientX: 130, clientY: 75, rect: {left: 30, top: 25, width: 200, height: 100}};
  const css: SceneProjection | null = projectScenePoint(view.camera, [0,0,0], pointer.rect);
  assert.ok(css);
  assert.deepEqual([css.clientX,css.clientY],[pointer.clientX,pointer.clientY]);
  const ray: SceneClientRay | null = rayFromClientPoint(view.camera,{...css,rect:pointer.rect});
  assert.ok(ray);
  assert.deepEqual(ray.direction.map(v=>v||0),[0,0,-1]);
  // Reject malformed tuple at the package declaration as well as runtime.
  if (false) {
    // @ts-expect-error a world point needs all three coordinates
    projectScenePoint(view.camera,[0,0],pointer.rect);
  }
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
{
  // A scene that shares fewer particles than its emitters ask for.
  const crowded = buildSceneV2({version: '2', nodes: [{id: 'floor', primitive: {kind: 'box'}}], effectLimits: {maxParticles: 60}, effects: [
    {id: 'smoke', kind: 'particles', rate: 40, lifetime: 1}, {id: 'sparks', kind: 'particles', rate: 50, lifetime: 1, priority: 2}]});
  try { assert.deepEqual(crowded.effects?.quota, [{id: 'smoke', requested: 40, granted: 10}, {id: 'sparks', requested: 50, granted: 50}]); } finally { crowded.dispose(); }
  const stage = buildSceneV2({version: '2', nodes: [{id: 'door', primitive: {kind: 'box'}}]});
  try {
    const cinematic = {format: 'this.cinematic/1' as const, duration: 1, tracks: [
      {type: 'node' as const, node: 'door', keys: [{at: 0, position: [0, 0, 0] as [number, number, number]}, {at: 1, position: [0, 2, 0] as [number, number, number]}]},
      {type: 'camera' as const, keys: [{at: 0, position: [0, 1, 6] as [number, number, number], lookAt: {node: 'door'}}]},
    ]};
    const binding = createCinematicBinding(cinematic, stage);
    const saved: CinematicThreeState = binding.capture();
    binding.apply(sampleCinematic(cinematic, 0.5));
    assert.equal(stage.objects.get('door')?.position.y, 1);
    binding.restore(saved);
    assert.equal(stage.objects.get('door')?.position.y, 0);
  } finally {
    stage.dispose();
  }
}
console.log('Installed strict TypeScript visual consumer: SceneV2 and picking through optional Three.js.');
