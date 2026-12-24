// A mesh that bones carry, or that takes other shapes, is looked for where it is: against its points, one by one, where Three
// has each of them, and never against the module that is under test.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {Bone, Box3, BoxGeometry, BufferAttribute, BufferGeometry, DirectionalLight, DoubleSide, Frustum, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, Raycaster, Scene, Skeleton, SkinnedMesh, Sphere, Vector3} from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {boundMeshes, instanceScenery, pickSceneObject} from '@this-rs/3d/three';
import {frameScene} from '../src/camera.js';
import {leafAsset} from './fixtures/rig-glb.mjs';

const random = seed => () => ((seed = Math.imul(seed ^ seed >>> 15, seed | 1) + 0x6d2b79f5 | 0) >>> 0) / 2 ** 32;
const between = (r, low, high) => low + (high - low) * r();

/** A mesh of as many points, carried by up to four of as many bones, which hang from one another; and it takes other shapes. */
function figure(r, {points = 60, bones = 9, shapes = 2, relative = true, skew = false} = {}) {
  const geometry = new BufferGeometry(), triple = size => Float32Array.from({length: 3 * points}, () => between(r, -size, size)), at = triple(1);
  geometry.setAttribute('position', new BufferAttribute(at, 3));
  if (shapes) { geometry.morphTargetsRelative = relative; geometry.morphAttributes.position = Array.from({length: shapes}, () => { const by = triple(.4); return new BufferAttribute(relative ? by : by.map((v, k) => v + at[k]), 3); }); }
  geometry.setIndex([...Array(points - points % 3).keys()]);
  const root = new Group(), chain = [];
  if (!bones) root.add(new Mesh(geometry, new MeshStandardMaterial()));
  else {
    geometry.setAttribute('skinIndex', new BufferAttribute(Uint16Array.from({length: 4 * points}, () => Math.floor(r() * bones)), 4));
    geometry.setAttribute('skinWeight', new BufferAttribute(Float32Array.from({length: 4 * points}, () => r() < .4 ? 0 : r()), 4));
    const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial()); mesh.normalizeSkinWeights();
    for (let k = 0; k < bones; k++) { const bone = new Bone(); (k ? chain[Math.floor(r() * k)] : root).add(bone); chain.push(bone); }
    place(r, chain, 1); root.add(mesh); root.updateMatrixWorld(true); mesh.bind(new Skeleton(chain));
    if (skew) mesh.scale.set(between(r, .5, 2), between(r, .5, 2), between(r, .5, 2));
  }
  const mesh = root.children.find(child => child.isMesh); mesh.updateMorphTargets();
  return {root, mesh, chain, pose: () => { place(r, chain, 2, skew); mesh.morphTargetInfluences?.forEach((_, k) => { mesh.morphTargetInfluences[k] = between(r, -.5, 2); }); mesh.position.set(between(r, -3, 3), between(r, -3, 3), 0); mesh.rotation.set(r(), r(), r()); }};
}
function place(r, chain, far, skew = false) {
  for (const bone of chain) {
    bone.position.set(between(r, -far, far), between(r, -far, far), between(r, -far, far)); bone.rotation.set(between(r, -3, 3), between(r, -3, 3), between(r, -3, 3));
    const size = between(r, .7, 1.4); bone.scale.set(size, skew ? between(r, .7, 1.4) : size, size);
  }
}
const pointsOf = mesh => Array.from({length: mesh.geometry.attributes.position.count}, (_, k) => mesh.getVertexPosition(k, new Vector3()));
const spheres = mesh => { const sphere = mesh.boundingSphere.clone(); return [sphere, sphere.clone().applyMatrix4(mesh.matrixWorld)]; };

test('the sphere goes round every point, wherever bones and shapes have it, and not much further', t => {
  const r = random(9), loose = {plain: [], skewed: [], shapes: []};
  for (let k = 0; k < 90; k++) {
    const kind = ['plain', 'skewed', 'shapes'][k % 3], one = figure(r, {bones: kind === 'shapes' ? 0 : 1 + Math.floor(r() * 12), shapes: kind === 'shapes' ? 1 + Math.floor(r() * 4) : k % 4, relative: k % 2 === 0, skew: kind === 'skewed'});
    boundMeshes(one.root);
    for (let again = 0; again < 4; again++) {
      one.pose(); one.root.updateMatrixWorld(true);
      const [own, world] = spheres(one.mesh), points = pointsOf(one.mesh), slack = 1e-6 * (1 + own.radius);
      for (const p of points) {
        ok(own.center.distanceTo(p) <= own.radius + slack, `${kind} ${k}: a point is ${own.center.distanceTo(p) - own.radius} m out of its sphere`);
        p.applyMatrix4(one.mesh.matrixWorld); ok(world.center.distanceTo(p) <= world.radius + 10 * slack, `${kind} ${k}, in the world`);
      }
      const least = new Box3().setFromPoints(points).getBoundingSphere(new Sphere()).radius;
      loose[kind].push(world.radius / least);
    }
  }
  const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
  t.diagnostic(JSON.stringify(Object.fromEntries(Object.entries(loose).map(([kind, list]) => [kind, {middle: +middle(list).toFixed(2), most: +Math.max(...list).toFixed(2)}]))));
  ok(middle(loose.plain) < 2 && middle(loose.shapes) < 2.2 && middle(loose.skewed) < 4, 'a sphere that is much too large leaves nothing out');
});

const leaf = async t => {
  const catalog = await createAssetCatalog([leafAsset(6)]), built = await buildSceneV2WithAssets({version: '2', nodes: [{id: 'leaf', asset: 'leaf', castsShadow: true}, {id: 'still', position: [0, -9, 0], primitive: {kind: 'sphere', radius: 1}}]}, {assetCatalog: catalog});
  t.after(() => built.dispose());
  const {root, clips} = built.assets.get('leaf'), animator = createAssetAnimator(root, clips, {approvedNames: ['flex']});
  animator.play('flex', {atTick: 0});
  let mesh; root.traverse(o => { if (o.isSkinnedMesh) mesh = o; });
  return {built, root, mesh, sample: tick => { animator.sample(tick); built.scene.updateMatrixWorld(true); }};
};
const view = (camera, at, away = [0, 0, 4]) => { camera.position.set(at[0] + away[0], at[1] + away[1], at[2] + away[2]); camera.lookAt(...at); camera.updateMatrixWorld(true); return new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); };

test('one whose clip takes it away is drawn, shaded and found where it has gone, and no longer where it was', async t => {
  // Its corner on the X axis goes from one metre to seven in a second. The two others stay.
  const {built, root, mesh, sample} = await leaf(t), eye = new PerspectiveCamera(20, 1, .1, 50), lamp = new OrthographicCamera(-.5, .5, .5, -.5, .1, 20), rect = {left: 0, top: 0, width: 100, height: 100};
  const plain = new SkinnedMesh(mesh.geometry, mesh.material); plain.bind(mesh.skeleton, mesh.bindMatrix); root.add(plain);
  const seen = (tick, at) => {
    sample(tick);
    const sight = view(eye, at), shade = view(lamp, at, [0, 8, .1]);
    return [sight.intersectsObject(mesh), shade.intersectsObject(mesh), pickSceneObject(eye, built.objects, {clientX: 50, clientY: 50, rect})?.id ?? null, sight.intersectsObject(plain)];
  };
  const tip = [6.5, .02, 0], base = [.1, .8, 0];
  deepEqual(seen(0, tip), [false, false, null, false], 'nobody is there yet');
  deepEqual(seen(60, tip), [true, true, 'leaf', false], 'there it is; Three alone leaves it out');
  deepEqual(seen(60, base).slice(0, 3), [true, true, 'leaf']);
  // Above it, beside it and behind the eye there is nothing, and it is left out; but what is above it shades it.
  for (const at of [[3, 6, 0], [-9, 0, 0], [3, 0, -30]]) deepEqual(seen(60, at).slice(0, 3), [false, at[1] > 0, null], String(at));
  // And back.
  deepEqual(seen(0, tip), [false, false, null, false]);
  // A copy of it, that a host makes, is no other.
  sample(60);
  const twin = clone(root), copied = []; twin.position.set(0, 5, 0); built.scene.add(twin); built.scene.updateMatrixWorld(true);
  twin.traverse(o => { if (o.isSkinnedMesh) copied.push(view(eye, [6.5, 5.02, 0]).intersectsObject(o)); });
  equal(copied[0], true);
  // Between two frames, its node was moved and nothing was drawn: a pointer finds it all the same.
  root.position.set(0, 2, 0); const {length} = new Raycaster(new Vector3(6, 2.05, 9), new Vector3(0, 0, -1)).intersectObject((root.updateWorldMatrix(true, true), mesh), false);
  equal(length, 1);
});

test('the box that a host asked for once is not the one that a pointer goes by later', async t => {
  const {mesh, root, sample} = await leaf(t), ray = () => new Raycaster(new Vector3(6, .05, 9), new Vector3(0, 0, -1)).intersectObject(mesh, false).length;
  sample(0);
  near(new Box3().setFromObject(root), [0, 0, 0], [1, 1, 0]);
  sample(60);
  equal(ray(), 1);
  // Every point again, since they have moved.
  near(new Box3().setFromObject(root), [0, 0, 0], [7, 1, 0]);
});
function near(box, min, max) { box.min.toArray().forEach((v, k) => ok(Math.abs(v - min[k]) < 1e-6, `${v} for ${min[k]}`)); box.max.toArray().forEach((v, k) => ok(Math.abs(v - max[k]) < 1e-6, `${v} for ${max[k]}`)); }

test('shapes that are taken together, and further than whole, are found', () => {
  // Two metres up and three, taken three times and twice: twelve.
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), 3)), lift = z => new BufferAttribute(Float32Array.of(0, 0, z, 0, 0, z, 0, 0, z), 3);
  geometry.morphTargetsRelative = true; geometry.morphAttributes.position = [lift(2), lift(3)];
  const mesh = new Mesh(geometry, new MeshStandardMaterial()), from = new Vector3(.2, 5.2, 14.5), hits = () => { mesh.updateMatrixWorld(true); return new Raycaster(from, new Vector3(0, -5, -2.5).normalize()).intersectObject(mesh, false).length; };
  mesh.morphTargetInfluences.splice(0, 2, 3, 2);
  equal(hits(), 0, 'Three goes by one shape at a time');
  equal(boundMeshes(mesh), mesh);
  equal(hits(), 1);
  // What the geometry says of itself, for all who share it, is what it was.
  equal(geometry.boundingSphere.radius < 4, true);
});

test('a class of the host is left as it is, and what nothing stretches has the very sphere of its geometry', () => {
  class Own extends SkinnedMesh {}
  const own = new Own(new BufferGeometry()), still = new Mesh(new BoxGeometry(1, 2, 3)), turned = new Mesh(new BoxGeometry(3, 1, 1)), root = new Group().add(own, still, turned);
  still.scale.set(3, .1, 1); still.rotation.set(1, 2, 3); turned.rotation.set(3, 2, 1);
  boundMeshes(boundMeshes(root)); root.updateMatrixWorld(true);
  equal(Object.getPrototypeOf(own), Own.prototype); equal(own.boundingSphere, null);
  // Its own node stretches it along its own sides: Three has that right.
  for (const mesh of [still, turned]) { equal(mesh.boundingSphere, mesh.geometry.boundingSphere); equal(mesh.clone().boundingSphere, mesh.geometry.boundingSphere); }
});

/** A corner that is turned, inside a thing twice as long one way: Three has it in a ball of 1.58, and it is 2 away. */
const slanted = make => { const mesh = make(new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.of(0, 0, 0, Math.SQRT1_2, -Math.SQRT1_2, 0, 0, 0, .1, 0, 0, 0, -Math.SQRT1_2, Math.SQRT1_2, 0, 0, 0, .1), 3)), new MeshStandardMaterial({side: DoubleSide})), parent = new Group().add(mesh); parent.scale.set(2, 1, 1); mesh.rotation.z = Math.PI / 4; parent.updateMatrixWorld(true); return mesh; };
const kinds = {
  still: (geometry, material) => new Mesh(geometry, material),
  shape: (geometry, material) => { geometry.morphTargetsRelative = true; geometry.morphAttributes.position = [new BufferAttribute(new Float32Array(18), 3)]; const mesh = new Mesh(geometry, material); mesh.updateMorphTargets(); return mesh; },
  many: (geometry, material) => { const mesh = new InstancedMesh(geometry, material, 2); mesh.setMatrixAt(0, new Matrix4()); mesh.setMatrixAt(1, new Matrix4().makeRotationZ(Math.PI)); return mesh; },
};
test('what is turned inside something longer one way than the other is in sight as far as it goes, and found there', () => {
  // The edge of what is seen is at 1.8, between the ball that Three has and the corner.
  const eye = new OrthographicCamera(1.8, 3, 1, -1, .1, 20); eye.position.set(0, 0, 9); eye.updateMatrixWorld(true);
  const sight = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse));
  for (const [kind, make] of Object.entries(kinds)) {
    const theirs = slanted(make), ours = boundMeshes(slanted(make)), tip = theirs.localToWorld(theirs.getVertexPosition(1, new Vector3()));
    ok(tip.distanceTo(new Vector3(2, 0, 0)) < 1e-6);
    const seen = mesh => [sight.intersectsObject(mesh), new Raycaster(new Vector3(1.95, 5, .002), new Vector3(0, -1, 0)).intersectObject(mesh, false).length > 0];
    deepEqual(seen(theirs), [false, false], kind + ', as Three has it'); deepEqual(seen(ours), [true, true], kind);
    const {boundingSphere: own} = ours.geometry; ok(own === null || own.radius === theirs.geometry.boundingSphere.radius, 'what the geometry says of itself is for all who share it');
  }
});

test('so are the nodes of a scene, alone or many, those of an asset and a batch of scenery', async t => {
  const slab = {rotation: [0, 0, 45], primitive: {kind: 'box', width: 1, height: 1, depth: .1}}, bar = {scale: [2, 1, 1], primitive: {kind: 'box', width: .1, height: .1, depth: .1}}, catalog = await createAssetCatalog([leafAsset(0)]);
  const built = await buildSceneV2WithAssets({version: '2', nodes: [{id: 'bar', ...bar}, {id: 'one', parent: 'bar', ...slab}, {id: 'some', parent: 'bar', ...slab, instances: [{}, {position: [0, 0, .05]}]}, {id: 'leaf', parent: 'bar', asset: 'leaf'}]}, {assetCatalog: catalog}); t.after(() => built.dispose());
  // Two blocks of a host's own, under a node of its own, that become one batch.
  const outer = new Group(), inner = new Group(), block = new BoxGeometry(1, 1, .1), stuff = new MeshStandardMaterial(); outer.scale.set(2, 1, 1); inner.rotation.z = Math.PI / 4; outer.add(inner);
  const blocks = [0, .05].map(z => { const mesh = new Mesh(block, stuff); mesh.position.z = z; inner.add(mesh); return mesh; });
  const [batch] = instanceScenery(inner, blocks); ok(batch); built.scene.updateMatrixWorld(true); outer.updateMatrixWorld(true);
  const eye = new OrthographicCamera(1.35, 3, 1, -1, .1, 20); eye.position.set(0, 0, 9); eye.updateMatrixWorld(true);
  const sight = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse)), pointer = new Raycaster(new Vector3(1.38, 0, 9), new Vector3(0, 0, -1));
  for (const [name, mesh] of [['one', built.objects.get('one')], ['some', built.objects.get('some')], ['batch', batch]]) { ok(sight.intersectsObject(mesh), name + ' is in sight'); ok(pointer.intersectObject(mesh, false).length > 0, name + ' is found'); }
  built.assets.get('leaf').root.traverse(o => { if (o.isMesh) ok(Object.getPrototypeOf(o) !== Mesh.prototype && Object.getPrototypeOf(o) !== SkinnedMesh.prototype, 'a mesh of an asset'); });
});

test('no point is out of its sphere under nodes that stretch and turn one another, and the sphere is not much too wide', t => {
  const r = random(21), wide = [], beyond = {still: 0, shape: 0, many: 0};
  for (let k = 0; k < 240; k++) {
    const kind = Object.keys(kinds)[k % 3], points = Float32Array.from({length: 60}, () => between(r, -1, 1)), geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3)), mesh = kinds[kind](geometry, new MeshStandardMaterial());
    if (kind === 'shape') { geometry.morphAttributes.position = [new BufferAttribute(Float32Array.from({length: 60}, () => between(r, -.5, .5)), 3)]; mesh.morphTargetInfluences[0] = between(r, 0, 1.5); }
    let top = mesh; for (let depth = 0; depth < 1 + k % 4; depth++) { const parent = new Group().add(top); place(r, [top], 1, true); top = parent; }
    top.scale.set(between(r, .3, 3), between(r, .3, 3), between(r, .3, 3)); top.updateMatrixWorld(true);
    const each = kind === 'many' ? [0, 1] : [null], all = each.flatMap(which => pointsOf(mesh).map(p => { if (which !== null) { const own = new Matrix4(); mesh.getMatrixAt(which, own); p.applyMatrix4(own); } return p.applyMatrix4(mesh.matrixWorld); }));
    const out = sphere => Math.max(...all.map(p => p.distanceTo(sphere.center) - sphere.radius)), three = new Sphere(); if (mesh.isInstancedMesh) mesh.computeBoundingSphere();
    three.copy(mesh.boundingSphere ?? (geometry.computeBoundingSphere(), geometry.boundingSphere)).applyMatrix4(mesh.matrixWorld); if (kind !== 'shape') beyond[kind] += out(three) > 1e-9;
    if (mesh.isInstancedMesh) mesh.boundingSphere = null; boundMeshes(mesh); if (mesh.isInstancedMesh) mesh.computeBoundingSphere();
    const ours = mesh.boundingSphere.clone().applyMatrix4(mesh.matrixWorld); ok(out(ours) < 1e-9, `${kind} ${k}: ${out(ours)} m out`);
    wide.push(ours.radius / new Box3().setFromPoints(all).getBoundingSphere(new Sphere()).radius);
  }
  wide.sort((a, b) => a - b); t.diagnostic(JSON.stringify({middle: wide[120], most: wide.at(-1), beyond}));
  ok(wide[120] < 1.8 && wide.at(-1) < 4 && beyond.still > 0, JSON.stringify({middle: wide[120], most: wide.at(-1), beyond}));
});

test('a figure whose points are in centimetres is framed as large as it is', () => {
  const r = random(3), {root, mesh, chain} = figure(r, {bones: 1, shapes: 0});
  // As many exporters write one: the points a hundred times too large, and a bone that has them back at their size.
  mesh.geometry.attributes.position.array.forEach((v, k, all) => { all[k] = 100 * v; });
  chain[0].position.set(0, 0, 0); chain[0].rotation.set(0, 0, 0); chain[0].scale.setScalar(1); chain[0].updateMatrixWorld(true); mesh.skeleton.calculateInverses(); chain[0].scale.setScalar(.01);
  const scene = new Scene().add(root, new DirectionalLight()), camera = new PerspectiveCamera(45, 1), target = new Vector3();
  for (const of of [root, boundMeshes(root)]) { ok(of); camera.position.set(0, 0, 5); target.set(0, 0, 0); equal(frameScene(scene, camera, target, 1), true); const away = camera.position.distanceTo(target); ok(away > 2 && away < 8, String(away)); }
});
