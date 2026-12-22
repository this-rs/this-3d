// What anyone can read of a world is enough to go on from: a world built from
// it holds the same things in the same places, and every world built from it
// runs the same to the bit. It holds nothing opaque and nothing of the solver.
import {deepEqual, equal, notDeepEqual, ok, rejects} from 'node:assert/strict';
import test from 'node:test';
import {VISIBLE_FORMAT, createWorld} from '@this-rs/3d/world';

const box = (width, height, depth) => ({kind: 'box', width, height, depth}), solid = ({width, height, depth}) => ({kind: 'box', halfExtents: [width / 2, height / 2, depth / 2]});
const floor = box(60, .2, 60), beam = box(.2, .2, .2), bar = box(.1, 1, .1), cab = box(.8, .4, .5), crate = box(.4, .4, .4), pad = box(2, 2, 2), cell = box(1, .2, 1), lift = box(1, .2, 1);
// Everything a document can hold that changes: walkers, a stack, a swinging lamp with a motor and stops, a slider, a lift
// on its path, a sensor, bodies born and retired, an assembly, names the document does not know, streamed ground.
const document = {format: 'this.world/1', scene: {version: '2', nodes: [
  {id: 'floor', position: [0, -.1, 0], primitive: floor}, {id: 'pad', position: [0, 1, 0], primitive: pad},
  {id: 'ada', position: [4, 0, 0], primitive: {kind: 'sphere', radius: .3}}, {id: 'bo', position: [-4, 0, 1], primitive: {kind: 'sphere', radius: .3}},
  {id: 'low', position: [2, .2, 0], primitive: crate}, {id: 'high', position: [2.05, .6, 0], quaternion: [0, Math.sin(.2), 0, Math.cos(.2)], primitive: crate}, {id: 'ball', position: [0, 3, 0], primitive: {kind: 'sphere', radius: .2}},
  {id: 'gantry', position: [0, 4.2, 6], primitive: beam}, {id: 'lamp', position: [0, 3.5, 6], primitive: bar},
  {id: 'rail', position: [6, 2, 6], primitive: beam}, {id: 'slider', position: [6, 1.4, 6], primitive: crate},
  {id: 'lift', position: [-6, .5, -4], primitive: lift},
  {id: 'crate', position: [0, 3, -4], primitive: crate}, {id: 'spare', position: [3, 1, -4], primitive: crate},
  {id: 'cab', position: [6, .25, -6], primitive: cab}, {id: 'trailer', position: [4.8, .25, -6], primitive: cab}, {id: 'cell', position: [-8, .1, 4], primitive: cell},
]}, simulation: {actors: [{id: 'ada', radius: .3, jumpSpeed: 4}, {id: 'bo', radius: .3}], bodies: [
  {id: 'floor', mode: 'fixed', shape: solid(floor)}, {id: 'pad', mode: 'fixed', sensor: true, shape: solid(pad)},
  {id: 'low', mode: 'dynamic', shape: solid(crate), density: 40}, {id: 'high', mode: 'dynamic', shape: solid(crate), density: 40}, {id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius: .2}, velocity: [1, 0, .5], restitution: .6},
  {id: 'gantry', mode: 'fixed', shape: solid(beam)}, {id: 'lamp', mode: 'dynamic', shape: solid(bar)}, {id: 'rail', mode: 'fixed', shape: solid(beam)}, {id: 'slider', mode: 'dynamic', shape: solid(crate)},
  {id: 'lift', mode: 'kinematic', shape: solid(lift)},
  ...[['crate', crate], ['spare', crate], ['cab', cab], ['trailer', cab]].map(([id, p]) => ({id, mode: 'dynamic', activation: 'host', shape: solid(p)})),
  {id: 'cell', mode: 'fixed', activation: 'streamed', shape: solid(cell)},
], paths: [{id: 'lift', keys: [{tick: 0, position: [-6, .5, -4]}, {tick: 300, position: [-6, 3.5, -4]}]}], joints: [
  {kind: 'revolute', a: 'gantry', b: 'lamp', anchorA: [0, -.2, 0], anchorB: [0, .5, 0], axisA: [0, 0, 1], axisB: [0, 0, 1], options: {limits: [-1, 1.2], motor: {velocity: 2, damping: .5, maxForce: 6}}},
  {kind: 'prismatic', a: 'rail', b: 'slider', anchorA: [0, -.2, 0], anchorB: [0, .4, 0], axis: [0, 1, 0], limits: [-.5, .5]},
  {a: 'cab', b: 'trailer', anchorA: [-.6, 0, 0], anchorB: [.6, 0, 0]},
]}};
const make = async (t, options, source = document) => { const world = await createWorld(source, options); t.after(() => world.dispose()); return world; };
const paces = {ada: tick => [Math.cos(tick / 25), Math.sin(tick / 25)], bo: tick => [tick % 90 < 60 ? .8 : 0, 0]};
/** What a host does to this world at a tick, from the tick alone. */
function play(world) {
  const tick = world.tick, options = {};
  if (tick === 10) options.spawns = [{body: 'crate', atTick: tick}, {body: 'cab', atTick: tick, position: [6, .25, -6]}, {body: 'trailer', atTick: tick, position: [4.8, .25, -6]}, {body: 'cell', atTick: tick}, {body: 'parcel-2', like: 'crate', atTick: tick, position: [1, 4, -4], rotation: [0, .6, 0, .8]}, {body: 'parcel-1', like: 'crate', atTick: tick, position: [-1, 1, -4]}];
  if (tick === 60) options.despawns = [{body: 'crate', atTick: tick}, {body: 'cell', atTick: tick}];
  if (tick === 75) options.spawns = [{body: 'cell', atTick: tick}, {body: 'spare', atTick: tick}];
  if (tick > 12 && world.rigidBodyReference('cab')) options.wrenches = [{body: 'cab', atTick: tick, force: [-2 * Math.sin(tick / 40), 0, 1]}];
  return world.step(['ada', 'bo'].map(id => world.actor(id).intent(paces[id](tick), tick, id === 'ada' && tick % 50 === 40 ? {jump: true} : {})), options);
}
const until = (world, tick) => { while (world.tick < tick) play(world); return world; };
const overWire = state => JSON.parse(JSON.stringify(state));
/** The same state, but for the length of a turn: a body that is given one makes it exactly one long. */
function sameState(rebuilt, told, what) {
  const turnless = ({bodies, ...rest}) => ({...rest, bodies: bodies.map(({rotation, ...row}) => row)});
  deepEqual(turnless(rebuilt), turnless(told), what);
  told.bodies.forEach(({id, rotation}, k) => ok(rotation.every((v, i) => Math.abs(v - rebuilt.bodies[k].rotation[i]) <= 1.8e-7), `${what}, turn of ${id}`));
}

test('a world told in plain numbers holds the same things in the same places, and says the same of itself', async t => {
  for (const tick of [0, 11, 43, 61, 90, 200]) {
    const world = until(await make(t), tick), told = world.visible(), rebuilt = await make(t, {visible: overWire(told)});
    deepEqual([told.format, told.tick, rebuilt.tick], [VISIBLE_FORMAT, tick, tick]);
    deepEqual(overWire(told), told, 'nothing is lost in text');
    sameState(rebuilt.visible(), told, 'tick ' + tick);
    for (const {id} of document.scene.nodes) deepEqual(rebuilt.pose(id)?.position, world.pose(id)?.position, id);
    deepEqual(rebuilt.admitted(), world.admitted());
    for (const {id} of told.bodies) { deepEqual(rebuilt.rigidBodyReference(id), world.rigidBodyReference(id)); deepEqual(rebuilt.rigidBodyKinematics(id)?.mass, world.rigidBodyKinematics(id)?.mass); }
    for (const id of ['crate', 'spare', 'cell']) deepEqual(rebuilt.removal(id), world.removal(id));
    // The hinge knows its angle and its stops, though the lamp hangs where the document never put it.
    for (const key of ['angle', 'angularVelocity']) ok(Math.abs(rebuilt.jointState(0)[key] - world.jointState(0)[key]) < 1e-5, key);
    deepEqual(rebuilt.jointState(0).limits, [-1, 1.2]);
    // Rays and sensors see what was told, before any step.
    deepEqual(rebuilt.raycast({origin: [2, 5, 0], direction: [0, -1, 0], maxDistance: 9}), world.raycast({origin: [2, 5, 0], direction: [0, -1, 0], maxDistance: 9}));
  }
});

test('every world built from one state runs the same to the bit, births, joints and jumps included; the one that told it only nearly', async t => {
  const world = until(await make(t), 43), told = overWire(world.visible());
  const [one, two] = [await make(t, {visible: told}), await make(t, {visible: overWire(told)})];
  deepEqual(one.checkpoint(), two.checkpoint());
  let apart = 0;
  while (one.tick < 260) {
    const [a, b] = [play(one), play(two)];
    deepEqual(a, b, 'tick ' + one.tick);
    const c = play(world);
    deepEqual([a.spawned, a.despawns], [c.spawned, c.despawns]);
    for (const id of ['ada', 'bo', 'low', 'high', 'lamp', 'slider', 'lift']) apart = Math.max(apart, Math.hypot(...one.pose(id).position.map((v, k) => v - world.pose(id).position[k])));
  }
  deepEqual(one.checkpoint(), two.checkpoint());
  notDeepEqual(one.checkpoint(), world.checkpoint());
  // What the solver remembered of its contacts is not told: that is all the difference.
  ok(apart > 0 && apart < 2e-3, `the world that told it went on ${apart} m away at most`);
  // A checkpoint of a rebuilt world is a checkpoint like any other.
  const resumed = await make(t, {snapshot: one.checkpoint()});
  for (let k = 0; k < 30; k++) deepEqual(play(resumed), play(one));
  t.diagnostic(`over 217 ticks the original goes at most ${(apart * 1000).toFixed(3)} mm away; ${JSON.stringify(told).length} bytes of text for ${told.bodies.length} bodies and ${told.actors.length} actors`);
});

test('resized boxes are told too, and what lies still goes on lying still, a hundred states in a row', async t => {
  const small = {format: 'this.world/1', scene: {version: '2', nodes: [{id: 'gate', position: [0, 1.5, 0], primitive: box(1, 1, 1)}, {id: 'low', position: [5, 1.2, 0], primitive: crate}, {id: 'slab', position: [5, .5, 0], primitive: box(2, 1, 2)}]},
    simulation: {bodies: [{id: 'gate', mode: 'fixed', resizeBox: true, shape: solid(box(1, 1, 1))}, {id: 'slab', mode: 'fixed', shape: solid(box(2, 1, 2))}, {id: 'low', mode: 'dynamic', shape: solid(crate)}]}};
  const world = await make(t, {}, small);
  world.step([], {boxResizes: [{body: 'gate', atTick: 0, halfExtents: [.5, 1.5, .25]}]});
  for (let k = 0; k < 120; k++) world.step();
  const told = world.visible(), rebuilt = await make(t, {visible: overWire(told)}, small);
  deepEqual(told.boxes, [{id: 'gate', halfExtents: [.5, 1.5, .25]}]);
  deepEqual(rebuilt.boxGeometry('gate').halfExtents, [.5, 1.5, .25]);
  let wandered = 0, current = rebuilt;
  for (let state = 0; state < 100; state++) {
    for (let k = 0; k < 1 + state % 40; k++) current.step();
    wandered = Math.max(wandered, Math.hypot(...current.pose('low').position.map((v, k) => v - world.pose('low').position[k])));
    current = await make(t, {visible: overWire(current.visible())}, small);
  }
  // Each time its friction starts again from nothing: less than two micrometres, but it adds up.
  ok(wandered > 0 && wandered < 2e-4, `the crate wandered ${wandered} m`);
  t.diagnostic(`a crate at rest wanders ${(wandered * 1e6).toFixed(1)} µm over a hundred states`);
});

test('a state that is not one of this document is refused, whatever is wrong with it', async t => {
  const told = until(await make(t), 90).visible(), wrong = change => { const state = overWire(told); change(state); return state; };
  const row = (state, id) => state.bodies.find(body => body.id === id);
  const refused = {
    'another format': s => { s.format = 'this.visible/2'; }, 'an unknown field': s => { s.extra = 1; }, 'no such tick': s => { s.tick = -1; },
    'an actor missing': s => { s.actors.pop(); }, 'an actor twice': s => { s.actors[1] = s.actors[0]; }, 'an actor nowhere': s => { s.actors[0].position = [0, null, 0]; },
    'a body missing': s => { s.bodies = s.bodies.filter(body => body.id !== 'low'); }, 'a body twice': s => { s.bodies.push(row(s, 'low')); }, 'a body of another document': s => { s.bodies.push({...row(s, 'low'), id: 'stranger'}); },
    'a body with no speed': s => { delete row(s, 'low').velocity; }, 'a lift with one': s => { row(s, 'lift').velocity = [0, 0, 0]; }, 'a turn that is none': s => { row(s, 'low').rotation = [0, 0, 0, 2]; },
    'ground that moved': s => { s.bodies.push({id: 'floor', position: [0, 0, 0], rotation: [0, 0, 0, 1], velocity: [0, 0, 0], spin: [0, 0, 0]}); },
    'an identity without its birth': s => { s.born = s.born.filter(birth => birth.id !== 'parcel-1'); }, 'a birth to come': s => { s.born[0].tick = 91; }, 'a model that is none': s => { s.born.find(birth => birth.id === 'parcel-1').like = 'low'; },
    'half an assembly': s => { s.bodies = s.bodies.filter(body => body.id !== 'cab'); }, 'one gone and here': s => { s.gone.push({...s.gone[0], id: 'low'}); }, 'boxes that do not resize': s => { s.boxes = [{id: 'floor', halfExtents: [1, 1, 1]}]; },
  };
  for (const [what, change] of Object.entries(refused)) await rejects(createWorld(document, {visible: wrong(change)}), Error, what);
  await rejects(createWorld(document, {visible: told, snapshot: {}}), /not both/);
  await rejects(createWorld({...document, simulation: {...document.simulation, actors: document.simulation.actors.slice(0, 1)}}, {visible: told}), Error, 'another document');
  equal((await make(t, {visible: wrong(() => {})})).tick, 90);
});
