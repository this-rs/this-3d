// Terrain tiles in the physics world: static height fields a host adds,
// replaces and removes by ID after the world was created.
import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PhysicsWorld, advanceFrame} from '@this-rs/3d';
import {createTerrainTiles} from '@this-rs/3d/terrain';

// No floor within reach: only tiles carry anything.
const FAR = {vertices: new Float32Array([0, -9000, 0, 1, -9000, 0, 0, -9000, 1]), triangles: new Uint32Array([0, 1, 2])};
const create = () => PhysicsWorld.create({terrain: FAR, groundHeight: () => -1e9});
const CELLS = 8, SIZE = 16, SIDE = CELLS + 1;
// Column-major heights from a function of the lattice steps (i along +x, j along +z).
const field = f => Float32Array.from({length: SIDE * SIDE}, (_, n) => f(Math.floor(n / SIDE), n % SIDE));
const level = y => ({heights: field(() => y), cells: CELLS, size: SIZE});
const sphere = {kind: 'sphere', radius: 0.5};
const drop = (physics, id, x, y, z) => physics.addRigidBody(id, {position: [x, y, z], shape: sphere});
const settle = (physics, ticks = 240) => { for (let t = 0; t < ticks; t++) physics.step(); };
function ground(physics, x, z) {
  physics.refreshQueries();
  const hit = physics.world.castRay(new physics.R.Ray({x, y: 500, z}, {x: 0, y: -1, z: 0}), 1000, true,
    physics.R.QueryFilterFlags.EXCLUDE_DYNAMIC);
  return hit ? 500 - hit.timeOfImpact : null;
}

test('a body rests on an added tile and falls once the tile is removed', async () => {
  const physics = await create();
  const colliders = physics.world.colliders.len();
  const collider = physics.addTerrainTile('a', {...level(3), origin: [100, 0, -40]});
  ok(collider.handle !== undefined);
  equal(physics.hasTerrainTile('a'), true);
  equal(physics.terrainTileCount, 1);
  equal(physics.world.colliders.len(), colliders + 1);
  drop(physics, 'ball', 108, 5, -32);
  settle(physics);
  ok(Math.abs(physics.getRigidPose('ball').position[1] - 3.5) < 0.01, 'the ball rests on the tile');
  equal(physics.removeTerrainTile('a'), true);
  equal(physics.removeTerrainTile('a'), false);
  equal(physics.hasTerrainTile('a'), false);
  equal(physics.world.colliders.len(), colliders + 1, 'only the ball is left');
  // The resting ball was asleep: removing its support wakes it.
  settle(physics, 60);
  ok(physics.getRigidPose('ball').position[1] < 0, 'the ball falls through where the tile was');
  equal(ground(physics, 108, -32), null, 'no ray finds the removed tile');
  physics.dispose();
});

test('a replaced tile changes the contact height at once, for rays and for bodies', async () => {
  const physics = await create();
  physics.addTerrainTile('a', level(10));
  drop(physics, 'ball', 8, 11, 8);
  settle(physics);
  ok(Math.abs(physics.getRigidPose('ball').position[1] - 10.5) < 0.01);
  ok(Math.abs(ground(physics, 8, 8) - 10) < 1e-4);
  const before = physics.world.colliders.len();
  physics.replaceTerrainTile('a', level(4));
  equal(physics.world.colliders.len(), before, 'one collider in, one out');
  equal(physics.terrainTileCount, 1);
  ok(Math.abs(ground(physics, 8, 8) - 4) < 1e-4, 'rays see the new surface without a tick');
  settle(physics);
  ok(Math.abs(physics.getRigidPose('ball').position[1] - 4.5) < 0.01, 'the ball came down to the new surface');
  // Up again, with another shape and another place.
  physics.replaceTerrainTile('a', {heights: field((i, j) => 0.5 * i + 0.25 * j), cells: CELLS, size: SIZE, origin: [0, 20, 0]});
  ok(Math.abs(ground(physics, 5, 9) - (20 + 0.5 * 2.5 + 0.25 * 4.5)) < 1e-3);
  throws(() => physics.replaceTerrainTile('unknown', level(0)), /Unknown terrain tile: unknown/);
  physics.dispose();
});

test('the character controller walks onto a tile added mid-run and loses it when it goes', async () => {
  const physics = await create();
  physics.addTerrainTile('start', level(0));
  physics.attachActorAtFeet('walker', 12, 0, 8, 0.35);
  const walk = (ticks, dx) => {
    let last;
    for (let t = 0; t < ticks; t++) last = advanceFrame(physics, [{id: 'walker', dx, dy: -0.05, dz: 0}]).movements[0];
    return last;
  };
  ok(walk(20, 0).grounded);
  // No neighbour yet: past the edge there is nothing to stand on.
  physics.addTerrainTile('next', {...level(0), origin: [16, 0, 0]});
  const across = walk(120, 0.06);
  ok(across.grounded && across.position.x > 18, `walked across the seam to x = ${across.position.x}`);
  ok(Math.abs(across.position.y - (0.22 + 0.35)) < 0.05);
  equal(physics.removeTerrainTile('next'), true);
  const falling = walk(30, 0);
  ok(!falling.grounded && falling.position.y < -0.5, 'without its tile the actor falls');
  physics.dispose();
});

test('terrain tiles are terrain to a permeable move, like the creation-time floor', async () => {
  const physics = await create();
  physics.addTerrainTile('a', level(0));
  physics.attachActorAtFeet('digger', 8, 0, 8, 0.35);
  advanceFrame(physics, [{id: 'digger', dx: 0, dy: -0.05, dz: 0}]);
  physics.refreshQueries();
  const solid = physics.movePetDelta('digger', 0, -0.4, 0);
  ok(solid.dy > -0.1, 'the tile stops an ordinary move');
  const soft = physics.movePetDelta('digger', 0, -0.4, 0, {terrainPermeable: true});
  ok(Math.abs(soft.dy + 0.4) < 1e-6, 'a permeable move passes through it');
  physics.dispose();
});

test('both height orders give the same ground, and it is the one that was described', async () => {
  const physics = await create();
  const f = (i, j) => 3 + 0.7 * i - 0.2 * j + 0.05 * i * j;
  const column = field(f);
  const row = Float32Array.from({length: SIDE * SIDE}, (_, n) => f(n % SIDE, Math.floor(n / SIDE)));
  physics.addTerrainTile('column', {heights: column, cells: CELLS, size: SIZE, origin: [0, 0, 0]});
  physics.addTerrainTile('row', {heights: row, cells: CELLS, size: SIZE, origin: [100, 0, 0], heightOrder: 'row-major'});
  for (const [i, j] of [[0, 0], [3, 1], [1, 6], [8, 8], [5, 2]]) {
    // At a vertex, slightly inside the tile at its border.
    const [x, z] = [i, j].map(k => Math.min(SIZE - 1e-3, Math.max(1e-3, k * 2)));
    ok(Math.abs(ground(physics, x, z) - f(i, j)) < 5e-3, `column-major at ${i},${j}`);
    ok(Math.abs(ground(physics, 100 + x, z) - f(i, j)) < 5e-3, `row-major at ${i},${j}`);
  }
  // Inside a cell: the split runs from (i + 1, j) to (i, j + 1).
  const centre = (a, b, c, d) => (b + c) / 2;
  ok(Math.abs(ground(physics, 7, 5) - centre(f(3, 2), f(4, 2), f(3, 3), f(4, 3))) < 1e-3);
  ok(Math.abs(ground(physics, 107, 5) - centre(f(3, 2), f(4, 2), f(3, 3), f(4, 3))) < 1e-3);
  // The caller's row-major array is not modified.
  equal(row[1], Math.fround(f(1, 0)));
  physics.dispose();
});

test('a generated tile becomes its collider, and bears where its triangles are', async () => {
  const terrain = await createTerrainTiles(await readFile(new URL('../build/terrain.wasm', import.meta.url)));
  const tile = terrain.generateTile({
    recipe: {seed: 20_261_217, amplitude: 240, wavelength: 300, ridge: 0.6}, x: -3, z: 5, cells: 64, cellSize: 2, heightOrder: 'column-major',
  });
  const physics = await create();
  physics.addTerrainTile(tile.key, {heights: tile.heights, cells: tile.cells, size: tile.size, origin: [tile.x * tile.size, 0, tile.z * tile.size]});
  const side = tile.cells + 1, at = n => tile.positions.subarray(3 * n, 3 * n + 3);
  let state = 7, worst = 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let n = 0; n < 500; n++) {
    const [i, j] = [Math.floor(random() * tile.cells), Math.floor(random() * tile.cells)];
    // A point strictly inside one of the two triangles of the cell, from the indices.
    const t = (j * tile.cells + i) * 6 + (n % 2) * 3;
    const [p, q, r] = [...tile.indices.subarray(t, t + 3)].map(at);
    let [u, v] = [random(), random()];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const w = 1 - u - v, mix = k => u * p[k] + v * q[k] + w * r[k];
    worst = Math.max(worst, Math.abs(ground(physics, mix(0), mix(2)) - mix(1)));
  }
  ok(worst < 1e-3, `collider and rendered triangles are ${worst} m apart`);
  equal(side * side, tile.heights.length);
  physics.dispose();
  terrain.dispose();
});

test('an invalid tile is refused before anything changes', async () => {
  const physics = await create();
  const colliders = physics.world.colliders.len();
  const good = level(1);
  physics.addTerrainTile('kept', good);
  physics.refreshQueries();
  const cases = [
    [{...good, heights: Array.from(good.heights)}, /`heights` must be a Float32Array/],
    [{...good, heights: good.heights.subarray(1)}, /`heights` must be a Float32Array of \(cells \+ 1\)² values/],
    [{...good, heights: field((i, j) => i === 3 && j === 4 ? NaN : 0)}, /`heights` must be finite/],
    [{...good, heights: field(() => 2e6)}, /`heights` must be finite and within/],
    [{...good, cells: 0}, /`cells` must be an integer in 1\.\.=256/],
    [{...good, cells: 8.5}, /`cells`/],
    [{...good, cells: 257}, /`cells`/],
    [{...good, size: 0}, /`size` must be in/],
    [{...good, size: Infinity}, /`size`/],
    [{...good, origin: [0, 0]}, /`origin` must be \[x, y, z\]/],
    [{...good, origin: [0, NaN, 0]}, /`origin`/],
    [{...good, heightOrder: 'rows'}, /`heightOrder` must be "column-major" or "row-major"/],
    [{...good, friction: 2}, /`friction` must be in 0\.\.=1/],
    [{...good, collisionGroups: [1]}, /Invalid collisionGroups/],
    [{...good, height: 3}, /Invalid terrain tile: expected/],
    [null, /Invalid terrain tile: expected/],
  ];
  for (const [spec, message] of cases) {
    throws(() => physics.addTerrainTile('new', spec), message);
    throws(() => physics.replaceTerrainTile('kept', spec), message);
  }
  throws(() => physics.addTerrainTile('kept', good), /Invalid or duplicate terrain tile ID/);
  throws(() => physics.addTerrainTile({}, good), /Invalid or duplicate terrain tile ID/);
  equal(physics.world.colliders.len(), colliders + 1);
  equal(physics.terrainTileCount, 1);
  equal(physics.queriesStale, false, 'a refused tile does not mark queries stale');
  ok(Math.abs(ground(physics, 8, 8) - 1) < 1e-4, 'the tile in place is untouched by refused replacements');
  physics.dispose();
});

test('collision groups of a tile are honoured', async () => {
  const physics = await create();
  physics.addTerrainTile('ghost', {...level(5), collisionGroups: [0x0002, 0x0002]});
  physics.addTerrainTile('solid', {...level(0)});
  physics.addRigidBody('ball', {position: [8, 7, 8], shape: sphere, collisionGroups: [0x0001, 0x0001]});
  settle(physics);
  ok(Math.abs(physics.getRigidPose('ball').position[1] - 0.5) < 0.01, 'the ball ignores the tile of another group');
  physics.dispose();
});

test('a thousand tiles added, replaced and removed leave nothing behind', async () => {
  const physics = await create();
  physics.addTerrainTile('resident', level(0));
  drop(physics, 'ball', 8, 1, 8);
  settle(physics, 120);
  const heights = [0, 1, 2, 3].map(y => field((i, j) => y + 0.1 * i + 0.05 * j));
  const cycle = n => {
    const id = `tile ${n % 7}`, origin = [32 + 16 * (n % 5), 0, 16 * (n % 3)];
    physics.addTerrainTile(id, {heights: heights[n % 4], cells: CELLS, size: SIZE, origin});
    if (n % 2) physics.replaceTerrainTile(id, {heights: heights[(n + 1) % 4], cells: CELLS, size: SIZE, origin});
    if (n % 10 === 0) advanceFrame(physics, []);
    equal(physics.removeTerrainTile(id), true);
  };
  // Warm up, so arenas and the wasm memory reach their working size.
  for (let n = 0; n < 200; n++) cycle(n);
  advanceFrame(physics, []);
  const [colliders, bodies, snapshot] = [physics.world.colliders.len(), physics.world.bodies.len(), physics.world.takeSnapshot().length];
  const memory = process.memoryUsage().arrayBuffers;
  for (let n = 0; n < 1000; n++) cycle(n);
  advanceFrame(physics, []);
  equal(physics.world.colliders.len(), colliders);
  equal(physics.world.bodies.len(), bodies);
  equal(physics.terrainTileCount, 1);
  equal(physics.terrainHandles.size, 1);
  equal(physics.world.takeSnapshot().length, snapshot, 'the serialized world is the size it was');
  // The wasm memory (an ArrayBuffer) did not grow by as much as one tile per cycle.
  ok(process.memoryUsage().arrayBuffers - memory < 1000 * SIDE * SIDE * 4 / 4, 'memory is flat');
  settle(physics, 60);
  ok(Math.abs(physics.getRigidPose('ball').position[1] - 0.5) < 0.01, 'the resident tile still carries its ball');
  physics.dispose();
});

test('tiles survive a checkpoint with their IDs', async () => {
  const physics = await create();
  physics.addTerrainTile('a', {...level(2), origin: [0, 0, 0]});
  physics.addTerrainTile(7, {...level(6), origin: [16, 1, 0]});
  drop(physics, 'ball', 8, 3, 8);
  settle(physics);
  const saved = physics.checkpoint();
  deepEqual(saved.terrainTiles.map(({key, cells, size, origin}) => [key, cells, size, origin]),
    [['a', CELLS, SIZE, [0, 0, 0]], [7, CELLS, SIZE, [16, 1, 0]]]);
  const restored = await PhysicsWorld.restore(structuredClone(saved), {groundHeight: () => -1e9});
  equal(restored.terrainTileCount, 2);
  ok(restored.hasTerrainTile('a') && restored.hasTerrainTile(7));
  restored.queriesStale = true;
  ok(Math.abs(ground(restored, 24, 8) - 7) < 1e-4);
  settle(restored, 30);
  ok(Math.abs(restored.getRigidPose('ball').position[1] - 2.5) < 0.01);
  // The restored IDs still drive the same colliders.
  restored.replaceTerrainTile(7, {...level(9), origin: [16, 0, 0]});
  ok(Math.abs(ground(restored, 24, 8) - 9) < 1e-4);
  equal(restored.removeTerrainTile('a'), true);
  settle(restored, 60);
  ok(restored.getRigidPose('ball').position[1] < 0);
  // One of this build that lost its list is damaged. One written before tiles existed has none, and no seal either: it restores with none.
  const {terrainTiles, ...lost} = physics.checkpoint(), {seal, ...older} = {...lost, producer: lost.producer.replace(/[0-9a-f]{64}$/, '0'.repeat(64))};
  await rejects(PhysicsWorld.restore(lost, {groundHeight: () => -1e9}), /Damaged physics checkpoint/);
  const plain = await PhysicsWorld.restore(older, {groundHeight: () => -1e9}, {checkpointMigration: 'accept-physics-change'});
  equal(plain.terrainTileCount, 0);
  for (const world of [physics, restored, plain]) world.dispose();
});
