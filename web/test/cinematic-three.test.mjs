import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {AnimationClip, Group, Object3D, PerspectiveCamera, Vector3, VectorKeyframeTrack} from 'three';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createCinematicPlayer, sampleCinematic, validateCinematic} from '@this-rs/3d/cinematic';
import {createCinematicBinding} from '@this-rs/3d/cinematic/three';
import {buildSceneV2} from '@this-rs/3d/scene-v2';

const format = 'this.cinematic/1';
const scene = () => ({
  version: '2',
  camera: {position: [4, 3, 6], target: [0, 1, 0], fov: 45},
  lights: [{kind: 'ambient', intensity: 1}, {kind: 'directional', direction: [-1, -2, -1], intensity: 2}, {kind: 'point', position: [0, 3, 0], color: [1, 1, 1]}],
  nodes: [
    {id: 'cart', primitive: {kind: 'box'}, position: [10, 0, 0], rotation: [0, 90, 0]},
    {id: 'rider', parent: 'cart', primitive: {kind: 'sphere'}, position: [0, 2, 1]},
    {id: 'door', primitive: {kind: 'box'}, position: [0, 1, -3], scale: [1, 2, 0.1]},
  ],
});
const cinematic = () => ({format, duration: 4, tracks: [
  {type: 'camera', keys: [
    {at: 0, position: [0, 2, 8], target: [0, 1, 0], fov: 60},
    {at: 2, position: [4, 2, 8], target: [0, 1, 0], fov: 30},
    {at: 2, cut: true, follow: {node: 'rider', offset: [0, 1, 0]}, lookAt: {node: 'door'}, fov: 50},
  ]},
  {type: 'node', node: 'door', keys: [{at: 0, rotation: [0, 0, 0], visible: true}, {at: 2, rotation: [0, 90, 0], scale: 2}, {at: 3, visible: false}]},
  {type: 'node', node: 'cart', keys: [{at: 2, position: [10, 0, 0]}, {at: 4, position: [20, 0, 0]}]},
  {type: 'light', light: 2, keys: [{at: 0, intensity: 0, color: [1, 0, 0]}, {at: 4, intensity: 8, color: [0, 1, 0]}]},
]});
const near = (actual, expected, label) => actual.forEach((v, i) => ok(Math.abs(v - expected[i]) < 1e-6, label + ' ' + actual));

test('a sample moves the built objects, the lights in document order, then the camera', t => {
  const view = buildSceneV2(scene());
  t.after(() => view.dispose());
  const doc = validateCinematic(cinematic(), {scene: scene()});
  const binding = createCinematicBinding(doc, view);
  const door = view.objects.get('door'), cart = view.objects.get('cart');
  const point = view.scene.getObjectByProperty('isPointLight', true);

  binding.apply(sampleCinematic(doc, 1));
  near(view.camera.position.toArray(), [2, 2, 8], 'camera');
  equal(view.camera.fov, 45);
  deepEqual(view.target.toArray(), [0, 1, 0]);
  const forward = view.camera.getWorldDirection(new Vector3());
  near(forward.toArray(), new Vector3(-2, -1, -8).normalize().toArray(), 'camera direction');
  near([door.rotation.x, door.rotation.y, door.rotation.z], [0, Math.PI / 4, 0], 'door rotation');
  deepEqual(door.position.toArray(), [0, 1, -3], 'a channel without keys keeps the scene value');
  deepEqual(door.scale.toArray(), [2, 2, 2]);
  equal(door.visible, true);
  equal(point.intensity, 2);
  deepEqual(point.color.toArray(), [0.75, 0.25, 0]);
  deepEqual(cart.position.toArray(), [10, 0, 0]);

  // After the cut the camera rides a child of a moving, rotated parent: world space.
  binding.apply(sampleCinematic(doc, 3));
  deepEqual(cart.position.toArray(), [15, 0, 0]);
  near(view.camera.position.toArray(), [16, 3, 0], 'followed camera');
  near(view.target.toArray(), [0, 1, -3], 'looked-at node');
  equal(view.camera.fov, 50);
  equal(door.visible, false);
  // Scrubbing back gives the same pose as playing forward: nothing is carried between samples.
  binding.apply(sampleCinematic(doc, 1));
  near(view.camera.position.toArray(), [2, 2, 8], 'camera after seek');
  equal(door.visible, true);
  equal(point.intensity, 2);
});

test('a water effect before the light rig preserves cinematic light indices', t => {
  const view = buildSceneV2({...scene(), effects: [{kind: 'water', id: 'lake'}]});
  t.after(() => view.dispose());
  const doc = validateCinematic(cinematic());
  const binding = createCinematicBinding(doc, view);
  binding.apply(sampleCinematic(doc, 3));
  equal(view.scene.getObjectByProperty('isPointLight', true).intensity, 6);
});

test('capture and restore return the scene to the game exactly', t => {
  const view = buildSceneV2(scene());
  t.after(() => view.dispose());
  const doc = validateCinematic(cinematic());
  const binding = createCinematicBinding(doc, view);
  const read = () => JSON.stringify([
    view.camera.position.toArray(), view.camera.quaternion.toArray(), view.camera.fov, view.target.toArray(),
    ...['cart', 'rider', 'door'].map(id => { const o = view.objects.get(id); return [o.position.toArray(), o.quaternion.toArray(), o.scale.toArray(), o.visible]; }),
    ...view.scene.children.at(-1).children.filter(o => o.isLight).map(light => [light.intensity, light.color.toArray()]),
  ]);
  const before = read();
  const player = createCinematicPlayer(doc, {capture: binding.capture, restore: binding.restore});
  player.play();
  while (player.state === 'playing') binding.apply(player.advance(1 / 30));
  ok(read() !== before);
  equal(player.restore(), true);
  equal(read(), before);
  // The state is plain data limited to the touched channels.
  const state = binding.capture();
  deepEqual(state.nodes.map(row => Object.keys(row)), [['node', 'quaternion', 'scale', 'visible'], ['node', 'position']]);
  deepEqual(state.lights.map(row => Object.keys(row)), [['light', 'intensity', 'color']]);
  deepEqual(JSON.parse(JSON.stringify(state)), state);
  // Dropping a part keeps it as the cinematic left it.
  binding.apply(sampleCinematic(doc, 4));
  delete state.nodes;
  binding.restore(state);
  equal(view.objects.get('cart').position.x, 20);
  near(view.camera.position.toArray(), [4, 3, 6], 'restored camera');
});

test('a binding fails before the first frame when the scene does not match', t => {
  const view = buildSceneV2(scene());
  t.after(() => view.dispose());
  const node = id => ({format, duration: 1, tracks: [{type: 'node', node: id, keys: [{at: 0, visible: true}]}]});
  throws(() => createCinematicBinding(node('ghost'), view), /node "ghost" is not in the built scene/);
  throws(() => createCinematicBinding({format, duration: 1, tracks: [{type: 'camera', keys: [
    {at: 0, position: [0, 0, 1], lookAt: {node: 'ghost'}}]}]}, view), /node "ghost" is not in the built scene/);
  throws(() => createCinematicBinding({format, duration: 1, tracks: [{type: 'light', light: 3, keys: [{at: 0, intensity: 1}]}]}, view),
    /light 3 is not in the built scene/);
  throws(() => createCinematicBinding(node('door'), {objects: new Map()}), /buildSceneV2/);
  throws(() => createCinematicBinding({...node('door'), duration: 0}, view), /duration/);
  throws(() => createCinematicBinding(cinematic(), {scene: view.scene, objects: view.objects}), /needs a camera/);
  throws(() => createCinematicBinding(node('door'), view, {ticksPerSecond: 0.5}), /ticksPerSecond/);
  // A host camera and an explicit light list replace the built ones.
  const camera = new PerspectiveCamera(40, 1, 0.1, 100);
  const binding = createCinematicBinding(cinematic(), view, {camera, target: undefined});
  binding.apply(sampleCinematic(cinematic(), 0));
  deepEqual(camera.position.toArray(), [0, 2, 8]);
  equal(camera.fov, 60);
  // A scene without a light list gets the default pair, addressed the same way.
  const plain = buildSceneV2({version: '2', nodes: [{id: 'door', primitive: {kind: 'box'}}]});
  t.after(() => plain.dispose());
  const dim = {format, duration: 1, tracks: [{type: 'light', light: 1, keys: [{at: 0, intensity: 0.25}]}]};
  createCinematicBinding(dim, plain).apply(sampleCinematic(dim, 0));
  equal(plain.scene.getObjectByProperty('isDirectionalLight', true).intensity, 0.25);
});

test('clip tracks drive an asset animator by local tick and survive scrubbing', t => {
  const view = buildSceneV2(scene());
  t.after(() => view.dispose());
  const rig = new Group(), arm = new Object3D();
  arm.name = 'arm'; rig.add(arm);
  const clips = [
    new AnimationClip('Raise', 2, [new VectorKeyframeTrack('arm.position', [0, 2], [0, 0, 0, 0, 4, 0])]),
    new AnimationClip('Slide', 1, [new VectorKeyframeTrack('arm.position', [0, 1], [0, 0, 0, 6, 0, 0])]),
  ];
  const animator = createAssetAnimator(rig, clips, {approvedNames: ['Raise', 'Slide']});
  const doc = validateCinematic({format, duration: 6, tracks: [{type: 'clip', node: 'hero', keys: [
    {at: 1, clip: 'Raise'}, {at: 2, stop: true}, {at: 3, clip: 'Slide', speed: 2, loop: true}, {at: 5, clip: 'Raise', speed: 0.5}]}]},
  {clips: {hero: ['Raise', 'Slide']}});
  const binding = createCinematicBinding(doc, view, {animators: new Map([['hero', animator]])});
  const at = time => { binding.apply(sampleCinematic(doc, time)); return arm.position.toArray(); };
  arm.position.set(9, 9, 9);
  deepEqual(at(0.5), [9, 9, 9], 'no clip, no write');
  deepEqual(at(1.5), [0, 1, 0]);
  deepEqual(at(2), [9, 9, 9], 'a stop key gives the rest pose back');
  deepEqual(at(3.25), [3, 0, 0], 'speed 2: half the clip in a quarter second');
  deepEqual(at(3.75), [3, 0, 0], 'a looping clip wraps');
  deepEqual(at(6), [0, 1, 0], 'speed 0.5: one second in, half a second of clip');
  deepEqual(at(1.5), [0, 1, 0], 'scrubbing back restarts the earlier clip on its own time');
  deepEqual(at(1.25), [0, 0.5, 0]);
  binding.restore(binding.capture());
  deepEqual(arm.position.toArray(), [9, 9, 9], 'restore stops the clips this binding started');
  // Without an animator, clip samples are left to the host.
  createCinematicBinding(doc, view).apply(sampleCinematic(doc, 1.5));
});
