// How far from the origin physics stays accurate. Rapier keeps positions in
// f32: the step between two representable coordinates doubles at every power
// of two. This suite measures what that costs from 1 to 64 km and pins the
// ranges the rigid-body API admits (see docs/world-position-range.md).
import test from 'node:test';
import {equal, ok, throws} from 'node:assert/strict';
import {PhysicsWorld, advanceFrame} from '@this-rs/3d';

const FAR = {vertices: new Float32Array([0, -9000, 0, 1, -9000, 0, 0, -9000, 1]), triangles: new Uint32Array([0, 1, 2])};
const create = () => PhysicsWorld.create({terrain: FAR, groundHeight: () => -1e9});
const CELLS = 16, SIZE = 32, SIDE = CELLS + 1;
const flat = new Float32Array(SIDE * SIDE), slope = new Float32Array(SIDE * SIDE);
// y = 0.1 x + 0.05 z over the tile.
for (let i = 0; i < SIDE; i++) for (let j = 0; j < SIDE; j++) slope[i * SIDE + j] = 0.2 * i + 0.1 * j;

async function measure(D) {
  const physics = await create(), {R, world} = physics;
  // Tiles that end exactly at D: everything measured sits just inside D.
  // Built on the raw world: the measurement goes beyond what the API admits.
  const tile = (heights, x, z) => world.createCollider(R.ColliderDesc.heightfield(CELLS, CELLS, heights, {x: SIZE, y: 1, z: SIZE})
    .setTranslation(x + SIZE / 2, 0, z + SIZE / 2).setFriction(0.95));
  tile(slope, D - 64, D - 32); tile(flat, D - 32, D - 32);
  physics.queriesStale = true;
  physics.refreshQueries();
  let ray = 0;
  for (let n = 0; n < 400; n++) {
    const lx = 1 + (n * 0.6180339887 % 1) * 30, lz = 1 + (n * 0.7548776662 % 1) * 30;
    const hit = world.castRay(new R.Ray({x: D - 64 + lx, y: 50, z: D - 32 + lz}, {x: 0, y: -1, z: 0}), 100, true);
    ray = Math.max(ray, Math.abs(50 - hit.timeOfImpact - (0.1 * lx + 0.05 * lz)));
  }
  const body = (collider, x, y, z, gravity = 1) => {
    const b = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setGravityScale(gravity).setCanSleep(false));
    world.createCollider(collider.setFriction(0.8), b);
    return b;
  };
  // At rest on the flat tile: a ball, and a stack of three boxes.
  const ball = body(R.ColliderDesc.ball(0.25), D - 20.3, 0.26, D - 8.7);
  const stack = [0, 1, 2].map(k => body(R.ColliderDesc.cuboid(0.25, 0.25, 0.25), D - 12.3, 0.26 + k * 0.51, D - 8.7));
  // Slow free motion, no gravity: what the position step does to a small velocity.
  const speeds = [0.01, 0.03, 0.1];
  const gliders = speeds.map((v, k) => {
    const b = body(R.ColliderDesc.ball(0.1), D - 28, 5 + k, D - 20, 0);
    b.setLinvel({x: v, y: 0, z: 0}, true);
    return {b, v, x0: b.translation().x};
  });
  let [low, high] = [Infinity, -Infinity];
  for (let t = 0; t < 600; t++) {
    physics.step();
    if (t >= 480) { const y = ball.translation().y; [low, high] = [Math.min(low, y), Math.max(high, y)]; }
  }
  const glide = gliders.map(({b, v, x0}) => (b.translation().x - x0) / (v * 10));
  // An actor walking at 0.12 m/s (2 mm a tick) for 5 s on the flat tile.
  physics.attachActorAtFeet('walker', D - 28.3, 0, D - 20.7, 0.35);
  for (let t = 0; t < 30; t++) advanceFrame(physics, [{id: 'walker', dx: 0, dy: -0.05, dz: 0}]);
  const from = physics.getPosition('walker').x;
  let airborne = 0;
  for (let t = 0; t < 300; t++) airborne += !advanceFrame(physics, [{id: 'walker', dx: 0.002, dy: -0.05, dz: 0}]).movements[0].grounded;
  const walk = (physics.getPosition('walker').x - from) / 0.6;
  const result = {
    km: D / 1000,
    'f32 step (mm)': +((Math.fround(D - 1) - Math.fround((D - 1) * (1 - 2 ** -24))) * 1000).toFixed(3),
    'ray error (mm)': +(ray * 1000).toFixed(3),
    'rest jitter (mm)': +((high - low) * 1000).toFixed(3),
    'stack top error (mm)': +((stack[2].translation().y - 1.25) * 1000).toFixed(2),
    'glide 0.01 m/s': +glide[0].toFixed(3), 'glide 0.03 m/s': +glide[1].toFixed(3), 'glide 0.1 m/s': +glide[2].toFixed(3),
    'walk 0.12 m/s': +walk.toFixed(3), airborne,
  };
  physics.dispose();
  return result;
}

test('f32 position error is measured from 1 to 64 km and bounded inside the admitted ranges', async t => {
  const rows = [];
  for (const D of [1000, 4000, 8000, 16000, 32768, 64000]) rows.push(await measure(D));
  for (const row of rows) t.diagnostic(JSON.stringify(row));
  const at = km => rows.find(row => row.km === km);
  // What rests does not degrade with horizontal distance (y stays small), and
  // static geometry answers rays to a fraction of a millimetre everywhere.
  for (const row of rows) {
    equal(row['rest jitter (mm)'], 0, `resting ball at ${row.km} km`);
    ok(Math.abs(row['stack top error (mm)']) < 3, `stack at ${row.km} km`);
    equal(row.airborne, 0, `walker at ${row.km} km`);
    ok(row['ray error (mm)'] < 0.5, `terrain ray at ${row.km} km`);
  }
  // Dynamic bodies, admitted to 1 km: slow free motion keeps its speed.
  for (const name of ['glide 0.03 m/s', 'glide 0.1 m/s'])
    ok(Math.abs(at(1)[name] - 1) < 0.05, `${name} at 1 km: ×${at(1)[name]}`);
  // ... and loses it beyond: this is why that range was not raised.
  ok(Math.abs(at(4)['glide 0.1 m/s'] - 1) > 0.1 && Math.abs(at(4)['glide 0.03 m/s'] - 1) > 0.5, 'slow glides are already off at 4 km');
  equal(at(16)['glide 0.1 m/s'], 0, 'a body at 0.1 m/s does not move at all at 16 km');
  // Fixed and kinematic bodies and terrain, admitted to 32.768 km: rays under
  // 0.2 mm, a 2 mm-a-tick kinematic walk within 10 %.
  const edge = at(32.768);
  ok(edge['ray error (mm)'] < 0.2);
  ok(Math.abs(edge['walk 0.12 m/s'] - 1) < 0.1, `walk at the edge of the static range: ×${edge['walk 0.12 m/s']}`);
  ok(Math.abs(at(64)['walk 0.12 m/s'] - 1) > 0.2, 'the same walk is off by more than 20 % at 64 km');
});

test('dynamic bodies are admitted to 1000 m, fixed and kinematic bodies and terrain tiles to 32768 m', async () => {
  const physics = await create();
  const shape = {kind: 'sphere', radius: 0.5};
  physics.addRigidBody('dynamic', {position: [1000, 0, -1000], shape});
  throws(() => physics.addRigidBody('beyond', {position: [1000.5, 0, 0], shape}), /Invalid body parameters/);
  physics.addRigidBody('fixed', {position: [32768, 0, -32768], shape, fixed: true});
  physics.addRigidBody('kinematic', {position: [-32768, 12, 32768], shape, kinematic: true});
  throws(() => physics.addRigidBody('beyond', {position: [32768.5, 0, 0], shape, fixed: true}), /Invalid body parameters/);
  throws(() => physics.addRigidBody('beyond', {position: [0, 0, -32769], shape, kinematic: true}), /Invalid body parameters/);
  // A malformed flag does not widen the range.
  throws(() => physics.addRigidBody('beyond', {position: [2000, 0, 0], shape, fixed: 1}), /Invalid body parameters/);
  physics.addTerrainTile('far', {heights: flat, cells: CELLS, size: SIZE, origin: [32768 - SIZE, 0, -32768]});
  throws(() => physics.addTerrainTile('beyond', {heights: flat, cells: CELLS, size: SIZE, origin: [32768 - SIZE + 1, 0, 0]}), /within ±32768 metres/);
  throws(() => physics.addTerrainTile('beyond', {heights: flat, cells: CELLS, size: SIZE, origin: [0, 0, -32769]}), /within ±32768 metres/);
  equal(physics.terrainTileCount, 1);
  physics.dispose();
});
