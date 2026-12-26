// What the inspector tells of where things reach and of what the joints hold, against a scene graph that knows nothing of it:
// the points of each solid, and the ends of each joint, put by Three where the world says that the bodies are.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {Box3, Matrix4, Quaternion, Vector3} from 'three';
import {createWorld} from '@this-rs/3d/world';
import {createWorldInspector} from '@this-rs/3d/world-inspect';

const fresh = async (t, document) => { const world = await createWorld(document); t.after(() => world.dispose()); return world; };
const frame = ({position, rotation}) => new Matrix4().compose(new Vector3(...position), new Quaternion(...rotation), new Vector3(1, 1, 1));
const near = (a, b, within, said) => a.forEach((v, k) => ok(Math.abs(v - b[k]) <= within, `${said}[${k}]: ${v} for ${b[k]}`));
const turn = (x, y, z) => { const n = Math.hypot(x, y, z, 1); return [x / n, y / n, z / n, 1 / n]; };

const corners = ([x, y, z]) => [-x, x].flatMap(a => [-y, y].flatMap(b => [-z, z].map(c => [a, b, c])));
const ROUND = Array.from({length: 7200}, (_, k) => [Math.cos(Math.PI * k / 3600), Math.sin(Math.PI * k / 3600)]);
/** Points of a shape, in its own frame, and how far beyond them it goes on every side. */
const pointsOf = shape => shape.kind === 'sphere' ? [[[0, 0, 0]], shape.radius] : shape.kind === 'box' ? [corners(shape.halfExtents), 0]
  : shape.kind === 'capsule' ? [[[0, -shape.halfHeight, 0], [0, shape.halfHeight, 0]], shape.radius] : shape.kind === 'convexHull' ? [shape.points, 0]
  : [ROUND.flatMap(([c, s]) => [-1, 1].map(end => [c * shape.radius, end * shape.halfHeight, s * shape.radius])), 0];
function reach(shape, pose, box = new Box3()) {
  const at = frame(pose);
  if (shape.kind === 'compound') { for (const {shape: part, position, rotation = [0, 0, 0, 1]} of shape.parts) grow(box, part, at.clone().multiply(frame({position, rotation}))); return box; }
  return grow(box, shape, at);
}
function grow(box, shape, at) {
  const [points, beyond] = pointsOf(shape);
  return box.union(new Box3().setFromPoints(points.map(p => new Vector3(...p).applyMatrix4(at))).expandByScalar(beyond));
}

const wedge = [[-.4, -.2, -.3], [.5, -.2, -.25], [.3, -.2, .3], [-.3, .4, .1], [.1, .5, 0]];
const heights = Array.from({length: 12}, (_, k) => .1 * (k * 7 % 5)), dune = {id: 'dune', kind: 'heights', cells: [3, 2], size: [3, 4], heights};
const SOLIDS = {
  ball: {shape: {kind: 'sphere', radius: .3}, position: [0, 3, 0], rotation: turn(.3, .1, -.4)},
  brick: {shape: {kind: 'box', halfExtents: [.5, .2, .1]}, position: [2, 3, 0], rotation: turn(.4, -.8, .3)},
  pill: {shape: {kind: 'capsule', radius: .15, halfHeight: .4}, position: [4, 3, 0], rotation: turn(.6, .2, .5)},
  drum: {shape: {kind: 'cylinder', radius: .35, halfHeight: .15}, position: [6, 3, 0], rotation: turn(-.5, .7, .4)},
  mallet: {shape: {kind: 'compound', parts: [{shape: {kind: 'box', halfExtents: [.3, .1, .1]}, position: [0, .5, 0], rotation: turn(.2, 0, .1)}, {shape: {kind: 'capsule', radius: .05, halfHeight: .4}, position: [0, 0, 0]}]}, position: [8, 3, 0], rotation: turn(.1, .9, -.6)},
  rock: {mode: 'fixed', shape: {kind: 'convexHull', points: wedge}, position: [10, 1, 0], rotation: turn(.3, .3, .8)},
};
const SCRAP = {kind: 'box', halfExtents: [.3, .1, .2]};
const yard = () => ({format: 'this.world/1', scene: {version: '2', nodes: [
  ...Object.entries(SOLIDS).map(([id, {position, rotation}]) => ({id, position, quaternion: rotation, primitive: {kind: 'sphere', radius: .05}})),
  {id: 'scrap', position: [-8, 5, 0], primitive: {kind: 'box', width: .6, height: .2, depth: .4}},
  {id: 'field', position: [0, 0, 20], quaternion: turn(0, .5, .2), primitive: {kind: 'sphere', radius: .05}},
  {id: 'zone', position: [2, 3, 0], primitive: {kind: 'box', width: 9, height: 9, depth: 9}},
  {id: 'walker', position: [-4, 0, 0], primitive: {kind: 'capsule', radius: .3, halfHeight: .5}}]},
simulation: {surfaces: [dune], bodies: [...Object.entries(SOLIDS).map(([id, {mode = 'dynamic', shape}]) => ({id, mode, shape})), {id: 'scrap', mode: 'dynamic', activation: 'host', shape: SCRAP}, {id: 'field', mode: 'fixed', shape: {kind: 'surface', surface: 'dune'}},
  {id: 'zone', mode: 'fixed', shape: {kind: 'box', halfExtents: [4.5, 4.5, 4.5]}, sensor: true}],
actors: [{id: 'walker', radius: .3, halfHeight: .5}]}});

test('the box that each solid is in, whatever it is made of, where the world has it at that tick', async t => {
  const source = yard(), world = await fresh(t, source), inspector = createWorldInspector(world, source);
  const held = () => {
    const {status, bounds, tick, reason} = inspector.capture({bounds: true});
    equal(status, 'ok', reason); equal(tick, world.tick);
    return new Map(bounds.map(({id, min, max}) => [id, {min, max}]));
  };
  const check = boxes => {
    for (const [id, {shape}] of Object.entries(SOLIDS)) {
      if (!world.pose(id)) { equal(boxes.has(id), false, id); continue; }
      const {min, max} = reach(shape, world.pose(id));
      near(boxes.get(id).min, min.toArray(), 3e-6, `${id} at ${world.tick}, min`); near(boxes.get(id).max, max.toArray(), 3e-6, `${id} at ${world.tick}, max`);
    }
  };
  const first = held();
  // Everything that touches something, once; the zone, which touches nothing, is not there.
  deepEqual([...first.keys()].sort(), [...Object.keys(SOLIDS), 'field', 'walker'].sort());
  check(first);
  // The field, by its own corners, x by x and then z by z; the walker, a capsule upright on its feet.
  const at = frame({position: [0, 0, 20], rotation: turn(0, .5, .2)}), field = new Box3().setFromPoints(heights.map((y, k) => new Vector3(Math.floor(k / 3) - 1.5, y, 2 * (k % 3) - 2).applyMatrix4(at)));
  near(first.get('field').min, field.min.toArray(), 1e-5, 'field, min'); near(first.get('field').max, field.max.toArray(), 1e-5, 'field, max');
  const [x, y, z] = world.pose('walker').position;
  near(first.get('walker').min, [x - .3, y - .8, z - .3], 1e-6, 'walker, min'); near(first.get('walker').max, [x + .3, y + .8, z + .3], 1e-6, 'walker, max');
  // Thrown and turning, one of them admitted since and one gone.
  world.step([], {wrenches: Object.entries(SOLIDS).filter(([, {mode}]) => mode !== 'fixed').map(([body], k) => ({body, atTick: 0, force: [4 * (k % 2), 90, 2 * k], torque: [9 - 3 * k, 5, 2 * k]})),
    spawns: [{body: 'late', like: 'scrap', atTick: 0, position: [-8, 5, 0], rotation: turn(.2, .3, .1)}]});
  for (let k = 0; k < 90; k++) {
    world.step([], k === 45 ? {despawns: [{body: 'drum', atTick: world.tick}]} : {});
    if (k % 9 === 0) check(held());
  }
  const last = held();
  deepEqual([...last.keys()].sort(), [...first.keys()].map(id => id === 'drum' ? 'late' : id).sort());
  const {min, max} = reach(SCRAP, world.pose('late'));
  near(last.get('late').min, min.toArray(), 1e-6, 'late, min'); near(last.get('late').max, max.toArray(), 1e-6, 'late, max');
});

const JOINTS = [
  {a: 'hook', b: 'bob', anchorA: [0, -.1, 0], anchorB: [0, .8, 0]},
  {kind: 'revolute', a: 'hook', b: 'door', anchorA: [2, 0, 0], anchorB: [-.5, 0, 0], axisA: [0, 0, 1], axisB: [0, 0, 1], options: {limits: [-1.2, .1]}},
  {kind: 'revolute', a: 'hook', b: 'fan', anchorA: [4, 0, 0], anchorB: [0, 0, 0], axisA: [0, 1, 0], axisB: [0, 1, 0], options: {motor: {velocity: 3, damping: 5, maxForce: 10}}},
  {kind: 'prismatic', a: 'hook', b: 'lift', anchorA: [6, 0, 0], anchorB: [0, 0, 0], axis: [0, 1, 0], limits: [-.75, .25]},
];
const mechanisms = () => {
  const tilt = turn(0, 0, .25), at = frame({position: [0, 4, 0], rotation: tilt}), from = p => new Vector3(...p).applyMatrix4(at).toArray();
  const node = (id, position, quaternion) => ({id, position, quaternion, primitive: {kind: 'sphere', radius: .1}}), box = (id, ...halfExtents) => ({id, mode: 'dynamic', shape: {kind: 'box', halfExtents}});
  return {format: 'this.world/1', scene: {version: '2', nodes: [node('hook', [0, 4, 0], tilt), node('bob', from([0, -.9, 0]), tilt), node('door', from([2.5, 0, 0]), tilt), node('fan', from([4, 0, 0]), tilt), node('lift', from([6, 0, 0]), tilt)]},
    simulation: {bodies: [{id: 'hook', mode: 'fixed', shape: {kind: 'box', halfExtents: [.05, .05, .05]}}, {id: 'bob', mode: 'dynamic', activation: 'host', shape: {kind: 'sphere', radius: .1}}, box('door', .5, .3, .05), box('fan', .6, .05, .1), box('lift', .2, .1, .2)], joints: JOINTS}};
};

test('where each joint holds, how far its two ends are from there, and how far it has gone', async t => {
  const source = mechanisms(), world = await fresh(t, source), inspector = createWorldInspector(world, source), read = () => { const {status, joints, reason} = inspector.capture({joints: true}); equal(status, 'ok', reason); return joints; };
  const worst = {apart: 0, lean: 0}, gone = [];
  // The ball is born in the first tick: until then its joint holds nothing.
  deepEqual(read().map(({present}) => present), [false, true, true, true]);
  deepEqual(read()[0], {joint: 0, kind: 'spherical', a: 'hook', b: 'bob', present: false});
  world.step([], {spawns: [{body: 'bob', atTick: 0}]});
  for (let tick = 1; tick <= 240; tick++) {
    const joints = read(), hook = frame(world.pose('hook'));
    deepEqual(joints.map(({joint, kind, a, b, present}) => [joint, kind, a, b, present]), JOINTS.map(({kind = 'spherical', a, b}, k) => [k, kind, a, b, true]));
    joints.forEach(({at, apart, axis, lean, travel}, k) => {
      const {anchorA, anchorB, b, axisA, axis: along} = JOINTS[k], other = frame(world.pose(b)), start = new Vector3(...anchorA).applyMatrix4(hook), end = new Vector3(...anchorB).applyMatrix4(other), gap = end.clone().sub(start);
      near(at, start.toArray(), 1e-6, `joint ${k} holds at`);
      if (k) near(axis, new Vector3(...axisA ?? along).normalize().transformDirection(hook).toArray(), 1e-6, `axis ${k}`);
      // What slides goes along its axis, and is apart from the line alone.
      const slid = k === 3 ? gap.dot(new Vector3(...axis)) : 0, off = gap.addScaledVector(new Vector3(...axis ?? [0, 0, 0]), -slid).length();
      if (k === 3) { near([travel], [slid], 1e-6, 'travel'); gone.push(travel); }
      near([apart], [off], 1e-6, `joint ${k} is apart by`);
      worst.apart = Math.max(worst.apart, apart); worst.lean = Math.max(worst.lean, lean ?? 0);
      equal(lean === undefined, k === 0);
    });
    // A hinge says of itself what the world says of it.
    for (const k of [1, 2]) { const {angle, angularVelocity, limits, motor} = joints[k], {joint, tick: when, ...told} = world.jointState(k); deepEqual({angle, angularVelocity, ...(limits ? {limits} : {}), ...(motor ? {motor} : {})}, told); equal(when, tick); }
    if (tick < 240) world.step([]);
  }
  ok(worst.apart < 1e-3 && worst.lean < 2e-3, JSON.stringify(worst));
  t.diagnostic(JSON.stringify({apartMillimetres: 1000 * worst.apart, leanMilliradians: 1000 * worst.lean, slid: [gone[11], gone.at(-1)]}));
  // The lift goes down its leaning shaft as on a slope, then stands on its stop.
  const steep = new Vector3(0, 1, 0).applyQuaternion(new Quaternion(...turn(0, 0, .25))).y;
  near([gone[11]], [-9.81 / 240 ** 2 * (48 * 49 / 2) * steep], 1e-5, 'after twelve ticks, of four quarters each'); near([gone.at(-1)], [-.75], 1e-5, 'on its stop');
  // And once the ball has left, nothing again.
  world.step([], {despawns: [{body: 'bob', atTick: world.tick}]});
  deepEqual(read().map(({present}) => present), [false, true, true, true]);
});

test('a view that lacks the read is told as one, and a document without joints has none', async t => {
  const source = yard(), world = await fresh(t, source);
  deepEqual(createWorldInspector(world, source).capture({joints: true}).joints, []);
  const blind = createWorldInspector({tick: 0, pose: id => world.pose(id)}, source).capture({bounds: true});
  equal(blind.status, 'unavailable'); equal(blind.reason, 'failed: the world offers no around');
});
