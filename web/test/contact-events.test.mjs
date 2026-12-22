// Contact events of the physics world: opt-in per body, named by host IDs,
// ordered, bounded, and identical after a checkpoint restore.
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {CONTACT_EVENT_LIMIT, PhysicsWorld, advanceFrame} from '@this-rs/3d';

const sphere = {kind: 'sphere', radius: 0.25};
const near = (a, b, tolerance, label) => ok(Math.abs(a - b) <= tolerance, `${label ?? ''} ${a} vs ${b}`);
// Step and collect every event, failing on a dropped one.
function run(physics, ticks) {
  const all = [];
  for (let t = 0; t < ticks; t++) {
    physics.step();
    const {events, dropped} = physics.drainContactEvents();
    equal(dropped, 0);
    all.push(...events);
  }
  return all;
}

test('a body that reports gets begin and end with point, normal and impulse; a silent world gets nothing', async t => {
  const quiet = await PhysicsWorld.create(); t.after(() => quiet.dispose());
  quiet.addRigidBody('ball', {position: [0, 1, 0], shape: sphere, restitution: 0.5});
  deepEqual(run(quiet, 120), []);

  const physics = await PhysicsWorld.create(); t.after(() => physics.dispose());
  physics.addRigidBody('ball', {position: [0, 3.25, 0], shape: sphere, restitution: 1, contactEvents: true});
  const events = run(physics, 600);
  const [first] = events;
  equal(first.kind, 'begin');
  deepEqual(first.a, {kind: 'floor'});
  deepEqual(first.b, {kind: 'body', id: 'ball', part: 0});
  equal(first.sensor, false);
  // The floor is at y = 0: the point is on it, the normal goes from the floor to the ball.
  near(first.point[0], 0, 1e-3, 'x'); near(first.point[1], 0, 0.06, 'y'); near(first.point[2], 0, 1e-3, 'z');
  deepEqual(first.normal.map(n => Math.round(n * 1e6) / 1e6), [0, 1, 0]);
  // Mass 4/3 π r³ (density 1), falling 3 m, then bouncing back at about half
  // the speed (restitution 1 against the floor's 0).
  const mass = 4 / 3 * Math.PI * 0.25 ** 3, speed = Math.sqrt(2 * 9.81 * 3);
  ok(first.impulse > mass * speed && first.impulse < mass * speed * 1.7, `impulse ${first.impulse} for m·v ${mass * speed}`);
  // It bounces: the pair ends, then begins again with a weaker impulse, and stays.
  const kinds = events.map(e => e.kind);
  deepEqual(kinds.slice(0, 3), ['begin', 'end', 'begin']);
  ok(events[2].impulse < first.impulse);
  equal(kinds.at(-1), 'begin');
  for (const e of events) {
    ok(Number.isInteger(e.tick) && e.tick >= 1 && e.tick <= 600);
    if (e.kind === 'end') deepEqual([e.point, e.normal, e.impulse], [null, null, null]);
  }
  deepEqual(events.map(e => e.tick), events.map(e => e.tick).toSorted((p, q) => p - q));
});

test('one reporting side is enough: silent bodies, compound parts, actors and terrain tiles are named', async t => {
  const far = {vertices: new Float32Array([0, -9000, 0, 1, -9000, 0, 0, -9000, 1]), triangles: new Uint32Array([0, 1, 2])};
  const physics = await PhysicsWorld.create({terrain: far, groundHeight: () => -1e9}); t.after(() => physics.dispose());
  physics.addTerrainTile('tile', {heights: new Float32Array(81), cells: 8, size: 16, origin: [-8, 0, -8]});
  physics.addRigidBody('silent', {position: [0, 0.5, 0], fixed: true, shape: {kind: 'box', halfExtents: [0.5, 0.5, 0.5]}});
  physics.addRigidBody('probe', {position: [0, 1.5, 0], shape: sphere, contactEvents: true});
  physics.addRigidBody('pair', {position: [4, 1, 0], contactEvents: true, shape: {kind: 'compound', parts: [
    {shape: {kind: 'sphere', radius: 0.25}, position: [-0.5, 0, 0]}, {shape: {kind: 'sphere', radius: 0.25}, position: [0.5, 0, 0]}]}});
  const events = run(physics, 120);
  const named = events.filter(e => e.kind === 'begin').map(e => JSON.stringify([e.a, e.b]));
  ok(named.includes(JSON.stringify([{kind: 'body', id: 'silent', part: 0}, {kind: 'body', id: 'probe', part: 0}])));
  ok(named.includes(JSON.stringify([{kind: 'terrain', id: 'tile'}, {kind: 'body', id: 'pair', part: 0}])));
  ok(named.includes(JSON.stringify([{kind: 'terrain', id: 'tile'}, {kind: 'body', id: 'pair', part: 1}])));
  for (const e of events.filter(e => e.kind === 'begin' && e.a.kind === 'terrain')) {
    near(e.point[1], 0, 0.06, 'on the tile'); near(e.normal[1], 1, 1e-4, 'up');
  }

  // Removing the tile ends its contacts, still named by the ID it had.
  ok(physics.removeTerrainTile('tile'));
  const after = run(physics, 2);
  deepEqual(after.map(e => [e.kind, e.a, e.b.id, e.b.part]), [
    ['end', {kind: 'terrain', id: 'tile'}, 'pair', 0], ['end', {kind: 'terrain', id: 'tile'}, 'pair', 1]]);
  // So does removing a body.
  physics.removeProp('probe');
  deepEqual(run(physics, 2).map(e => [e.kind, e.a.id, e.b.id]), [['end', 'silent', 'probe']]);
});

test('events of one step come in collider creation order, ends before begins, whatever the insertion order of the pairs', async t => {
  async function scene(order) {
    const physics = await PhysicsWorld.create(); t.after(() => physics.dispose());
    for (const i of order) physics.addRigidBody('b' + i, {position: [i - 4, 0.25 + 1e-3, 0], shape: sphere, contactEvents: true});
    return physics;
  }
  const physics = await scene([0, 1, 2, 3, 4, 5, 6, 7]);
  physics.step();
  const {events} = physics.drainContactEvents();
  equal(events.length, 8);
  deepEqual(events.map(e => e.b.id), ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7']);
  ok(events.every(e => e.kind === 'begin' && e.tick === 1 && e.a.kind === 'floor'));
  // Same history twice: the same events, value for value.
  const again = await scene([0, 1, 2, 3, 4, 5, 6, 7]);
  again.step();
  deepEqual(again.drainContactEvents().events, events);
  // Created in another order: the order of the events follows creation.
  const other = await scene([7, 3, 5, 1, 6, 0, 2, 4]);
  other.step();
  deepEqual(other.drainContactEvents().events.map(e => e.b.id), ['b7', 'b3', 'b5', 'b1', 'b6', 'b0', 'b2', 'b4']);
});

test('a restored world gives the same events as the world it was taken from', async t => {
  const physics = await PhysicsWorld.create(); t.after(() => physics.dispose());
  physics.addTerrainTile('ramp', {heights: Float32Array.from({length: 81}, (_, n) => Math.floor(n / 9) * 0.25), cells: 8, size: 8, origin: [2, 0, -4]});
  for (let i = 0; i < 6; i++) physics.addRigidBody('b' + i, {position: [i * 1.2 - 1, 1 + i * 0.4, 0.1 * i], shape: sphere, restitution: 0.6, ...(i % 2 === 0 ? {contactEvents: true} : {})});
  const before = run(physics, 30);
  ok(before.length > 0);
  // Pending events are not saved: the checkpoint asks for a drain.
  const saved = physics.checkpoint();
  const restored = await PhysicsWorld.restore(saved); t.after(() => restored.dispose());
  const a = run(physics, 180), b = run(restored, 180);
  ok(a.length >= 6, `${a.length} events after the checkpoint`);
  ok(a.some(e => e.a.kind === 'terrain' && e.a.id === 'ramp'), 'the tile is named after the restore');
  deepEqual(b, a);
});

test('pending events refuse a checkpoint, and the bound is reported, never silent', async t => {
  const physics = await PhysicsWorld.create(); t.after(() => physics.dispose());
  physics.addRigidBody('ball', {position: [0, 0.25 + 1e-3, 0], shape: sphere, contactEvents: true});
  physics.step();
  throws(() => physics.checkpoint(), /Drain contact events before taking a physics checkpoint/);
  equal(physics.drainContactEvents().events.length, 1);
  physics.checkpoint();

  // More begins in one step than the buffer keeps.
  const crowd = await PhysicsWorld.create({radius: 1e6}); t.after(() => crowd.dispose());
  const count = CONTACT_EVENT_LIMIT + 76, side = Math.ceil(Math.sqrt(count)), small = {kind: 'sphere', radius: 0.1};
  for (let i = 0; i < count; i++) crowd.addRigidBody('s' + i, {position: [(i % side - side / 2) * 0.3, 0.1 + 1e-3, (Math.floor(i / side) - side / 2) * 0.3], shape: small, contactEvents: true});
  crowd.step();
  const {events, dropped} = crowd.drainContactEvents();
  equal(events.length, CONTACT_EVENT_LIMIT);
  equal(dropped, 76);
  // The kept ones are the first in order, and the count starts again.
  deepEqual(events.map(e => e.b.id), Array.from({length: CONTACT_EVENT_LIMIT}, (_, i) => 's' + i));
  deepEqual(crowd.drainContactEvents(), {events: [], dropped: 0});
  throws(() => physics.addRigidBody('bad', {position: [0, 1, 0], shape: sphere, contactEvents: false}), /`contactEvents` must be true/);
});

test('a drum that reports is asked nothing while it rests: births, departures and its sleep go on, and what lands on it is told', async t => {
  const physics = await PhysicsWorld.create(); t.after(() => physics.dispose());
  physics.addRigidBody('drum', {position: [0, 0.2, 0], shape: {kind: 'cylinder', radius: 0.4, halfHeight: 0.2}, contactEvents: true});
  deepEqual(run(physics, 30).map(({kind, a, b}) => [kind, a.kind, b.id]), [['begin', 'floor', 'drum']]);
  physics.addRigidBody('ball', {position: [0, 3, 0], shape: sphere});
  physics.refreshQueries();
  physics.removeProp('ball');
  deepEqual(run(physics, 900), []);
  equal(physics.props.get('drum').body.isSleeping(), true);
  physics.addRigidBody('ball', {position: [0, 1, 0], shape: sphere});
  physics.refreshQueries();
  equal(physics.props.get('drum').body.isSleeping(), true);
  const [landed] = run(physics, 60);
  deepEqual([landed.kind, landed.a.id, landed.b.id], ['begin', 'drum', 'ball']);
});

test('a reporting sensor tells entries and exits of dynamic bodies and of actors', async t => {
  const physics = await PhysicsWorld.create(); t.after(() => physics.dispose());
  physics.addRigidBody('zone', {position: [0, 1, 0], fixed: true, sensor: true, contactEvents: true, shape: {kind: 'box', halfExtents: [0.5, 0.5, 0.5]}});
  physics.addRigidBody('mute', {position: [3, 1, 0], fixed: true, sensor: true, shape: {kind: 'box', halfExtents: [0.5, 0.5, 0.5]}});
  physics.addRigidBody('stone', {position: [0, 3, 0], shape: sphere});
  physics.addRigidBody('other', {position: [3, 3, 0], shape: sphere});
  const events = run(physics, 120);
  deepEqual(events.map(e => [e.kind, e.a.id, e.b.id, e.sensor, e.point, e.impulse]), [
    ['begin', 'zone', 'stone', true, null, null], ['end', 'zone', 'stone', true, null, null]]);

  // An actor walks through the zone, once the stone that fell in front of it is gone.
  physics.removeProp('stone');
  physics.addActor('walker', -2, 0, 0.3);
  const seen = [];
  for (let i = 0; i < 120; i++) {
    advanceFrame(physics, [{id: 'walker', dx: 0.05, dy: 0, dz: 0}]);
    seen.push(...physics.drainContactEvents().events);
  }
  deepEqual(seen.map(e => [e.kind, e.a, e.b, e.sensor]), [
    ['begin', {kind: 'body', id: 'zone', part: 0}, {kind: 'actor', id: 'walker'}, true],
    ['end', {kind: 'body', id: 'zone', part: 0}, {kind: 'actor', id: 'walker'}, true]]);
});
