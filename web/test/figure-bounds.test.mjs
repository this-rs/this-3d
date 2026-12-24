// A mesh that bones carry, or that takes other shapes, is looked for where it is: against its points, one by one, where Three
// has each of them, and never against the module that is under test.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {Bone, Box3, BufferAttribute, BufferGeometry, DirectionalLight, Frustum, Group, Matrix4, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, Raycaster, Scene, Skeleton, SkinnedMesh, Sphere, Vector3} from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {boundFigures, pickSceneObject} from '@this-rs/3d/three';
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
    boundFigures(one.root);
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
  equal(boundFigures(mesh), mesh);
  equal(hits(), 1);
  // What the geometry says of itself, for all who share it, is what it was.
  equal(geometry.boundingSphere.radius < 4, true);
});

test('a class of the host is left as it is, and so are a batch and what does not move', () => {
  class Own extends SkinnedMesh {}
  const own = new Own(new BufferGeometry()), still = new Mesh(new BufferGeometry()), root = new Group().add(own, still);
  boundFigures(boundFigures(root));
  equal(Object.getPrototypeOf(own), Own.prototype); equal(Object.getPrototypeOf(still), Mesh.prototype); equal(own.boundingSphere, null);
});

test('a figure whose points are in centimetres is framed as large as it is', () => {
  const r = random(3), {root, mesh, chain} = figure(r, {bones: 1, shapes: 0});
  // As many exporters write one: the points a hundred times too large, and a bone that has them back at their size.
  mesh.geometry.attributes.position.array.forEach((v, k, all) => { all[k] = 100 * v; });
  chain[0].position.set(0, 0, 0); chain[0].rotation.set(0, 0, 0); chain[0].scale.setScalar(1); chain[0].updateMatrixWorld(true); mesh.skeleton.calculateInverses(); chain[0].scale.setScalar(.01);
  const scene = new Scene().add(root, new DirectionalLight()), camera = new PerspectiveCamera(45, 1), target = new Vector3();
  for (const of of [root, boundFigures(root)]) { ok(of); camera.position.set(0, 0, 5); target.set(0, 0, 0); equal(frameScene(scene, camera, target, 1), true); const away = camera.position.distanceTo(target); ok(away > 2 && away < 8, String(away)); }
});
