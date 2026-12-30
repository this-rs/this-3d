import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {Group, Matrix4, Raycaster} from 'three';
import {createObserverLod} from '@this-rs/3d/three';
import {
  buildSceneV2, buildSceneV2WithAssets, createAssembledSceneResidency, mountSceneV2, mountSceneV2WithAssets,
} from '@this-rs/3d/scene-v2';
import {field} from '../examples/load-budget/corpus.mjs';

const high = {quality: 'high', instanceLod: true};
const sphere = {id: 'balls', primitive: {kind: 'sphere', radius: .5}, instances: [{}]};
const ortho = {version: '2', camera: {kind: 'orthographic', position: [0, 0, 5], left: -1, right: 1, top: 1, bottom: -1}, nodes: [sphere]};
const segments = view => view.objects.get('balls').geometry.parameters.widthSegments;

test('a player camera adapts loose and repeated primitives without replacing authored shapes', t => {
  const view = buildSceneV2({...ortho, nodes: [
    {id: 'balls', primitive: sphere.primitive}, {...sphere, id: 'group'}, {id: 'box', primitive: {kind: 'box'}},
  ]}, {quality: 'high'});
  const player = view.camera.clone();
  const [ball, group, box] = view.objects.values();
  const original = ball.geometry, cubes = box.geometry, matrices = group.instanceMatrix.array.slice();
  const detail = view.createPrimitiveLod();
  t.after(() => {detail.dispose(); view.dispose();});
  equal(segments(view), 128);
  equal(detail.update(player, 16, 16), true);
  equal(segments(view), 12);
  equal(ball.geometry, group.geometry);
  const small = ball.geometry;
  let releases = 0;
  small.addEventListener('dispose', () => releases++);
  player.zoom = 40;
  player.updateProjectionMatrix();
  equal(detail.update(player, 16, 16), true);
  equal(ball.geometry, original);
  equal(detail.update(view.camera, 16, 16), true);
  equal(ball.geometry, small);
  equal(box.geometry, cubes);
  deepEqual(group.instanceMatrix.array, matrices);
  throws(() => detail.update(player, 0, 0), /primitiveLod/);
  detail.dispose(); detail.dispose();
  equal(releases, 1);
  equal(ball.geometry, original);
});

test('detail follows physical pixels, with hysteresis, projection zoom and a fixed quality ceiling', t => {
  const view = buildSceneV2(ortho, high), fixed = buildSceneV2(ortho, {quality: 'high'});
  const standard = buildSceneV2(ortho, {instanceLod: true});
  t.after(() => {view.dispose(); fixed.dispose(); standard.dispose();});
  equal(fixed.updateInstanceLod(10, 10), false);
  equal(segments(fixed), 128);
  for (const [pixels, detail] of [[10, 12], [20, 24], [50, 48], [45, 48], [36, 24], [45, 24], [200, 128]]) {
    view.updateInstanceLod(2 * pixels, 2 * pixels);
    equal(segments(view), detail);
    equal(view.updateInstanceLod(2 * pixels, 2 * pixels), false);
  }
  view.camera.zoom = .1;
  view.camera.updateProjectionMatrix();
  view.updateInstanceLod(400, 400);
  equal(segments(view), 24);
  standard.updateInstanceLod(10, 10);
  equal(segments(standard), 12);
  standard.updateInstanceLod(4096, 4096);
  equal(segments(standard), 24);
});

test('the largest visible placement sets the detail, including parent transforms and edited matrices', t => {
  const source = {version: '2', camera: {position: [0, 0, 10], fov: 60}, nodes: [
    {id: 'root', primitive: {kind: 'box'}},
    {...sphere, parent: 'root', instances: [{}, {position: [90, 0, 9.5]}]},
  ]};
  const view = buildSceneV2(source, high), batch = view.objects.get('balls'), original = batch.geometry;
  t.after(() => view.dispose());
  view.updateInstanceLod(300, 300);
  equal(segments(view), 24);
  view.objects.get('root').scale.set(3, 1, 1);
  view.updateInstanceLod(300, 300);
  equal(segments(view), 48);
  batch.setMatrixAt(1, new Matrix4().makeTranslation(0, 0, 9.5));
  view.updateInstanceLod(300, 300);
  equal(batch.geometry, original);
  equal(batch.count, 2);
});

test('a rotated batch inside a stretched parent stays as detailed as its full projected width', t => {
  const view = buildSceneV2({...ortho, nodes: [
    {id: 'root', primitive: {kind: 'box'}, scale: [2, 1, 1]},
    {...sphere, parent: 'root', rotation: [0, 0, 45]},
  ]}, high);
  t.after(() => view.dispose());
  // 52 pixels across. The length of the longest basis vector alone gives only 41.
  view.updateInstanceLod(52, 52);
  equal(segments(view), 48);
});

test('off-screen casters retain detail for the directional shadow map', t => {
  const view = buildSceneV2({...ortho, nodes: [{...sphere, castsShadow: true, position: [3, 0, 0]}],
    lights: [{kind: 'directional', direction: [0, -1, 0], castsShadow: true, shadowExtent: 8}]}, high);
  t.after(() => view.dispose());
  view.updateInstanceLod(10, 10);
  equal(segments(view), 48);
  view.objects.get('balls').castShadow = false;
  view.updateInstanceLod(10, 10);
  equal(segments(view), 12);
});

test('focus selects detail in world space without changing instance identities or picking', t => {
  const side = {position: [8, 0, 0]};
  const view = buildSceneV2({version: '2', camera: {position: [0, 0, 10], fov: 90}, nodes: [
    sphere, {...sphere, id: 'side', instances: [side]}, {...sphere, id: 'both', instances: [side, {}]},
  ]}, high);
  t.after(() => view.dispose());
  const rig = new Group();
  rig.add(view.camera, ...view.objects.values());
  rig.position.set(100, 7, -90);
  rig.rotation.y = Math.PI / 2;
  view.scene.add(rig);
  const both = view.objects.get('both'), matrices = both.instanceMatrix.array.slice();
  const widths = () => [...view.objects.values()].map(mesh => mesh.geometry.parameters.widthSegments);
  const pick = x => {
    const ray = new Raycaster();
    ray.setFromCamera({x, y: 0}, view.camera);
    return ray.intersectObject(both)[0]?.instanceId;
  };
  // Both placements span about 27 pixels. Only the focused one crosses the
  // 48-pixel threshold, and the shared batch needs the larger of the two.
  for (const [focusX, expected] of [[0, [48, 24, 48]], [.8, [24, 48, 48]]]) {
    const observer = createObserverLod(view.camera, {profile: 'eagle', focusX});
    equal(view.updateInstanceLod(512, 512, observer), true);
    deepEqual(widths(), expected);
    equal(view.updateInstanceLod(512, 512, observer), false);
    deepEqual([pick(0), pick(.8)], [1, 0]);
    deepEqual(both.instanceMatrix.array, matrices);
  }
  view.updateInstanceLod(512, 512);
  deepEqual(widths(), [24, 24, 24]);
});

test('peripheral detail never discounts a visible or off-screen caster’s shadow texels', t => {
  const view = buildSceneV2({version: '2', camera: {position: [0, 0, 10], fov: 90},
    nodes: [{...sphere, castsShadow: true, position: [6, 0, 0]}],
    lights: [{kind: 'directional', direction: [0, -1, 0], castsShadow: true, shadowExtent: 16}]}, high);
  t.after(() => view.dispose());
  const observer = createObserverLod(view.camera, {profile: 'cat', focusX: -1});
  const mesh = view.objects.get('balls');
  for (const x of [6, 14]) {
    mesh.position.x = x;
    mesh.castShadow = true;
    view.updateInstanceLod(128, 128, observer);
    equal(segments(view), 48);
    mesh.castShadow = false;
    view.updateInstanceLod(128, 128, observer);
    equal(segments(view), 12);
  }
});

test('4,096 solids keep four batches and their instance IDs around the load-budget orbit', t => {
  const source = field(4096), view = buildSceneV2(source, high);
  t.after(() => view.dispose());
  const batches = [...view.objects.values()].filter(o => o.isInstancedMesh);
  equal(batches.length, 4);
  const original = batches.map(o => o.instanceMatrix.array.slice());
  const triangles = () => batches.reduce((n, o) => n + o.geometry.index.count / 3 * o.count, 0);
  const full = triangles();
  view.camera.aspect = 16 / 9;
  view.camera.updateProjectionMatrix();
  for (let k = 0; k < 32; k++) {
    const angle = k * Math.PI / 16;
    view.camera.position.set(40 * Math.sin(angle), 26, 40 * Math.cos(angle));
    view.camera.lookAt(0, 0, 0);
    view.updateInstanceLod(1920, 1080);
    ok(triangles() < full / 10);
    equal(batches.reduce((n, o) => n + o.count, 0), 4096);
  }
  deepEqual(batches.map(o => o.instanceMatrix.array), original);
});

test('all levels are admitted, reused and disposed together with their instance buffers', async () => {
  const residency = createAssembledSceneResidency({});
  const view = await buildSceneV2WithAssets(ortho, {...high, residency});
  const mesh = view.objects.get('balls'), levels = new Set(), freed = [];
  for (const size of [10, 60, 200, 600, 10, 60, 200, 600]) {
    view.updateInstanceLod(size, size);
    levels.add(mesh.geometry);
  }
  equal(levels.size, 4);
  const bytes = [...levels].reduce((n, g) => n + [g.index, ...Object.values(g.attributes)]
    .reduce((sum, a) => sum + a.array.byteLength, 0), mesh.instanceMatrix.array.byteLength);
  equal(view.footprint.geometryBufferBytes, bytes);
  equal(residency.stats().geometryBufferBytes, bytes);
  await rejects(buildSceneV2WithAssets(ortho, {...high, limits: {geometryBufferBytes: bytes - 1}}), /geometryBufferBytes/);
  for (const item of [mesh, ...levels]) item.addEventListener('dispose', () => freed.push(item));
  view.objects.clear();
  view.dispose(); view.dispose();
  equal(freed.length, 5);
  equal(new Set(freed).size, 5);
  equal(residency.stats().geometryBufferBytes, 0);
  throws(() => view.updateInstanceLod(100, 100), /disposed/);
});

test('invalid options fail before WebGL allocation, invalid dimensions before any LOD change', async t => {
  throws(() => mountSceneV2(null, ortho, {shadowUpdates: 'once'}), /shadowUpdates/);
  throws(() => buildSceneV2(ortho, {instanceLod: 1}), /instanceLod/);
  await rejects(mountSceneV2WithAssets(null, ortho, {instanceLod: null}), /instanceLod/);
  const view = buildSceneV2(ortho, high);
  t.after(() => view.dispose());
  for (const size of [NaN, Infinity, 0, -1]) throws(() => view.updateInstanceLod(512, size), /instanceLod/);
  equal(segments(view), 128);
});
