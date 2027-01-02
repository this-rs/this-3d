import test from 'node:test';
import {equal, ok, throws} from 'node:assert/strict';
import {Group, OrthographicCamera, PerspectiveCamera, Raycaster, Vector3} from 'three';
import {createObserverLod} from '@this-rs/3d/three';

const close = (actual, expected) => ok(Math.abs(actual - expected) < 1e-10, `${actual} ≈ ${expected}`);

test('the default observer is human and only accepts a perspective camera and a focus in the viewport', () => {
  const camera = new PerspectiveCamera();
  equal(createObserverLod(camera).profile, 'human');
  for (const options of [{profile: 'unknown'}, {profile: 'constructor'}, {profile: ['cat']},
    {focusX: NaN}, {focusY: Infinity}, {focusX: -1.01}, {focusY: 1.01}]) {
    throws(() => createObserverLod(camera, options), TypeError);
  }
  throws(() => createObserverLod(new OrthographicCamera()), TypeError);
  throws(() => createObserverLod(null), TypeError);
});

test('profiles trade central acuity for reach and protect nearby interactions', () => {
  const camera = new PerspectiveCamera();
  const [cat, human, plane, eagle] = ['cat', 'human', 'plane', 'eagle'].map(profile => {
    const observer = createObserverLod(camera, {profile});
    equal(observer.profile, profile);
    close(observer.detail(0, 0, -20), observer.reach);
    ok(observer.detail(0, 0, 1) >= 1);
    ok(observer.detail(0, 0, 0) >= 1);
    ok(observer.detail(8, 0, 0, 7) >= 1);
    const far = observer.detail(0, 0, -6000);
    ok(far > 0 && far < observer.reach);
    close(observer.detail(0, 0, 20), far);
    return observer;
  });
  ok(cat.reach < human.reach && human.reach < plane.reach && plane.reach < eagle.reach);
  ok(plane.detail(0, 0, -1200) > eagle.detail(0, 0, -1200));
  ok(cat.detail(0, 0, -20) > cat.detail(0, 0, -50));
  ok(cat.detail(0, 0, -50) > cat.detail(0, 0, -100));
});

test('detail falls smoothly across the cone and uses the whole bound, including the near edge', () => {
  const observer = createObserverLod(new PerspectiveCamera(), {profile: 'eagle'});
  const sample = (angle, radius) => observer.detail(20 * Math.sin(angle), 0, -20 * Math.cos(angle), radius);
  let previous = observer.reach;
  for (let degree = 0; degree <= 90; degree++) {
    const value = sample(degree * Math.PI / 180);
    ok(value <= previous + 1e-10 && previous - value < .1);
    previous = value;
  }
  const angle = 35 * Math.PI / 180;
  ok(sample(angle) < sample(angle, 3));
  ok(sample(angle, 3) < observer.reach);
  close(sample(angle, 8), observer.reach);
  close(sample(-angle, 3), sample(angle, 3));
});

test('NDC focus follows the Three picking ray on a parented, cropped camera and is snapshotted', () => {
  const camera = new PerspectiveCamera(80, 1, .1, 200);
  camera.setViewOffset(1600, 1200, 0, 20, 850, 590);
  camera.position.set(1, 2, 3);
  camera.rotation.set(.1, -.4, .6);
  const rig = new Group();
  rig.add(camera);
  rig.position.set(200, 100, -70);
  rig.rotation.set(.5, .8, -.2);
  const focusX = .85, focusY = -.9;
  const observer = createObserverLod(camera, {focusX, focusY});
  camera.updateWorldMatrix(true, false);
  const ray = new Raycaster();
  ray.setFromCamera({x: focusX, y: focusY}, camera);
  const point = ray.ray.at(25, new Vector3()).toArray();
  close(observer.detail(...point), observer.reach);
  ok(createObserverLod(camera).detail(...point) < observer.reach);
  rig.position.z += 1000;
  const moved = createObserverLod(camera, {focusX, focusY});
  ok(moved.detail(...point) < moved.reach);
  close(observer.detail(...point), observer.reach);
});
