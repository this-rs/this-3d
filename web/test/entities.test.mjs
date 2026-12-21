import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {checkpointBytes} from '../support/checkpoint-size.mjs';
import {COMPOSITION_FORMAT, createCompositionLibrary} from '@this-rs/3d/compositions';
import {describeEntities, despawnEntities, ENTITY_SCHEMA, resolveNodePoses, spawnEntities} from '@this-rs/3d/entities';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';

// A cart: a dynamic deck born on a host command, a mast standing on it, a
// flag hanging from the mast. Mast and flag are parts: they have no body.
const half = Math.SQRT1_2;
const cart = {format: COMPOSITION_FORMAT, id: 'cart', revision: 1,
  parameters: {length: {type: 'number', default: 1.2, min: .4, max: 3}},
  nodes: [
    {id: 'deck', primitive: {kind: 'box', width: {param: 'length'}, height: .2, depth: .8}},
    {id: 'mast', parent: 'deck', position: [.3, .6, 0], primitive: {kind: 'cylinder', radius: .05, height: 1}},
    // A quarter turn about Y, half a metre along the mast's own X.
    {id: 'flag', parent: 'mast', position: [.5, .3, 0], quaternion: [0, half, 0, half], primitive: {kind: 'quad', width: .4, height: .3}},
  ],
  bodies: [{node: 'deck', mode: 'dynamic', collider: 'exact', activation: 'host'}]};
const base = {format: 'this.world/1', scene: {version: '2', nodes: [
  {id: 'floor', position: [0, -.1, 0], primitive: {kind: 'box', width: 20, height: .2, depth: 20}},
  {id: 'beacon', position: [-4, 1, 0], rotation: [0, 90, 0], scale: 2, primitive: {kind: 'sphere', radius: .2}},
  {id: 'lamp', parent: 'beacon', position: [1, 0, 0], primitive: {kind: 'sphere', radius: .05}},
  // Three angles, a non-uniform scale and a turned child: the general case of the matrix product.
  {id: 'vane', position: [5, 2, -5], rotation: [30, 50, 20], scale: [1, 2, 1.5], primitive: {kind: 'box', width: .2, height: 1, depth: .2}},
  {id: 'tip', parent: 'vane', position: [.4, .5, -.3], rotation: [10, 0, 45], primitive: {kind: 'arrow', length: .5}},
  {id: 'pad', position: [0, .5, 4], primitive: {kind: 'box', width: 1, height: 1, depth: 1}},
]}, simulation: {bodies: [
  {id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [10, .1, 10]}},
  {id: 'pad', mode: 'fixed', sensor: true, shape: {kind: 'box', halfExtents: [.5, .5, .5]}},
]}};
const library = createCompositionLibrary([cart]);
const {document, instances} = library.instantiate(base, [
  {name: 'north', composition: {id: 'cart', revision: 1}, placement: [0, 2, -2]},
  {name: 'south', composition: {id: 'cart', revision: 1}, placement: [0, 2, 2], parameters: {length: 2}},
]);
const decks = instances.map(instance => instance.ids.deck);
const near = (a, b, tolerance = 1e-9) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
const rotate = ([x, y, z, w], [a, b, c]) => { // q · v · q⁻¹
  const ix = w * a + y * c - z * b, iy = w * b + z * a - x * c, iz = w * c + x * b - y * a, iw = -x * a - y * b - z * c;
  return [ix * w - iw * x - iy * z + iz * y, iy * w - iw * y - iz * x + ix * z, iz * w - iw * z - ix * y + iy * x];
};
// An independent scene graph: Three is given the document, its simulated
// roots are placed from the world, and its own world matrices are read back.
function threeMatrices(world) {
  const built = buildSceneV2(document.scene);
  try {
    const hidden = new Set();
    for (const body of document.simulation.bodies) {
      const pose = world.pose(body.id), object = built.objects.get(body.id);
      if (!pose) { hidden.add(body.id); continue; }
      object.position.fromArray(pose.position);
      object.quaternion.fromArray(pose.rotation);
    }
    built.scene.updateMatrixWorld(true);
    const matrices = new Map([...built.objects].map(([id, object]) => [id, [...object.matrixWorld.elements]]));
    return {hidden, matrix: id => matrices.get(id)};
  } finally { built.dispose(); }
}
function agreesWithThree(world) {
  const resolved = resolveNodePoses(document, world), three = threeMatrices(world);
  deepEqual(new Set(resolved.absent), three.hidden);
  for (const node of resolved.nodes) ok(near(node.matrix, three.matrix(node.id), 2e-6), node.id + ' at tick ' + resolved.tick);
  return resolved;
}

test('the component schema: one record per root, its lifetime, components and parts in propagation order', () => {
  const entities = describeEntities(document);
  deepEqual(entities.map(entity => [entity.id, entity.lifetime, Object.keys(entity.components).join('+'), entity.parts.join(',')]), [
    ['floor', 'authored', 'transform+visual+body', ''],
    ['beacon', 'authored', 'transform+visual', 'lamp'],
    ['vane', 'authored', 'transform+visual', 'tip'],
    ['pad', 'authored', 'transform+visual+sensor', ''],
    ['north.deck', 'host', 'transform+visual+body', 'north.mast,north.flag'],
    ['south.deck', 'host', 'transform+visual+body', 'south.mast,south.flag'],
  ]);
  ok(entities.every(entity => entity.schema === ENTITY_SCHEMA));
  const south = entities[5].components;
  deepEqual(south.transform, {position: [0, 2, 2], rotation: [0, 0, 0, 1], scale: [1, 1, 1]});
  deepEqual(south.body, {mode: 'dynamic', shape: {kind: 'box', halfExtents: [1, .1, .4]}});
  ok(near(entities[1].components.transform.rotation, [0, half, 0, half], 1e-12), 'degrees about Y become a quaternion');
  deepEqual(entities[1].components.transform.scale, [2, 2, 2]);
  // Records are detached from the document.
  south.body.shape.halfExtents[0] = 9;
  equal(describeEntities(document)[5].components.body.shape.halfExtents[0], 1);
  throws(() => describeEntities({scene: {nodes: [{id: 'a', parent: 'b', primitive: {kind: 'box'}}, {id: 'b', parent: 'a', primitive: {kind: 'box'}}]}}), /cycle/);
  throws(() => describeEntities(null), /world document/);
});

test('two copies are born in one tick, one is turned, the other retired: poses, parts, queries and receipts agree', async t => {
  const world = await createWorld(document);
  t.after(() => world.dispose());
  for (let k = 0; k < 5; k++) world.step();
  // Before birth the world holds neither cart: both are absent, with none of their parts.
  const before = agreesWithThree(world);
  deepEqual(before.absent, decks);
  deepEqual(before.nodes.map(node => node.id), ['floor', 'beacon', 'lamp', 'vane', 'tip', 'pad']);
  // A static hierarchy: the lamp is one local metre along the beacon's X, turned a quarter about Y and doubled.
  ok(near(before.nodes[2].position, [-4, 1, -2], 1e-12), String(before.nodes[2].position));
  equal(world.raycast({origin: [0, 6, -2], direction: [0, -1, 0], maxDistance: 20}).id, 'floor');

  // One batch, one tick, both carts, the second at a pose the host chooses.
  const yaw = [0, Math.sin(.3), 0, Math.cos(.3)];
  const born = world.step([], {spawns: spawnEntities(decks, 5, {'south.deck': {position: [3, 2, 2], rotation: yaw}})});
  // A body commanded at tick 5 exists from tick 6: that tick is its generation.
  deepEqual(born.spawned.map(spawn => [spawn.id, spawn.tick]), [['north.deck', 6], ['south.deck', 6]]);
  const after = agreesWithThree(world);
  deepEqual(after.absent, []);
  deepEqual(after.nodes.map(node => [node.id, node.entity]).slice(6),
    [['north.deck', 'north.deck'], ['north.mast', 'north.deck'], ['north.flag', 'north.deck'],
      ['south.deck', 'south.deck'], ['south.mast', 'south.deck'], ['south.flag', 'south.deck']]);
  // Each part is where its parent's pose puts its authored offset: closed form, no renderer.
  const check = () => {
    const {nodes} = resolveNodePoses(document, world), at = Object.fromEntries(nodes.map(node => [node.id, node]));
    for (const name of ['north', 'south']) {
      const deck = world.pose(name + '.deck');
      if (!deck) continue;
      const mast = deck.position.map((v, k) => v + rotate(deck.rotation, [.3, .6, 0])[k]);
      ok(near(at[name + '.mast'].position, mast, 1e-6), name + ' mast');
      // The flag's offset is in the mast's frame, which is the deck's frame.
      ok(near(at[name + '.flag'].position, mast.map((v, k) => v + rotate(deck.rotation, [.5, .3, 0])[k]), 1e-6), name + ' flag');
      ok(near(deck.position, at[name + '.deck'].position, 0) && near(deck.rotation, at[name + '.deck'].rotation, 1e-6));
    }
    return at;
  };
  check();
  ok(Math.abs(world.pose('south.deck').position[0] - 3) < .05 && near(world.pose('south.deck').rotation, yaw, 1e-3), 'born where and how the host said');

  // One copy is turned by a torque; the other is not touched by it.
  const south = () => world.pose('south.deck');
  for (let k = 0; k < 40; k++) {
    world.step([], {wrenches: world.tick < 12 ? [{body: 'north.deck', atTick: world.tick, torque: [0, 6, 0]}] : []});
    agreesWithThree(world);
    check();
  }
  const turned = world.pose('north.deck');
  ok(Math.abs(turned.rotation[1]) > .2, 'the north cart turned about Y: ' + turned.rotation);
  ok(near(south().rotation, yaw, 1e-3), 'the south cart kept the heading it was born with: ' + south().rotation);
  // The query sees the deck the poses describe: 0.1 m above its centre.
  const hit = world.raycast({origin: [turned.position[0], 6, turned.position[2]], direction: [0, -1, 0], maxDistance: 20});
  equal(hit.id, 'north.deck');
  ok(Math.abs(6 - hit.distance - (turned.position[1] + .1)) < 2e-3, String(hit.distance));

  // The other copy is retired as a block, bound to its generation.
  const where = south().position, retire = despawnEntities(world, ['south.deck'], world.tick);
  deepEqual(retire, [{body: 'south.deck', atTick: 46, generation: 6}]);
  const gone = world.step([], {despawns: retire});
  deepEqual(gone.despawned.map(event => [event.id, event.reason]), [['south.deck', 'host-request']]);
  const final = agreesWithThree(world);
  deepEqual(final.absent, ['south.deck']);
  ok(!final.nodes.some(node => node.entity === 'south.deck'), 'its parts left with it');
  ok(final.nodes.some(node => node.id === 'north.flag'));
  equal(world.raycast({origin: [where[0], 6, where[2]], direction: [0, -1, 0], maxDistance: 20}).id, 'floor');
  throws(() => despawnEntities(world, ['south.deck'], world.tick), /not a dynamic body the world holds/);
});

test('cycle, stale generation, overflow and a refusal at the end of a batch leave checkpoint and journal identical', async t => {
  const world = await createWorld(document);
  t.after(() => world.dispose());
  for (let k = 0; k < 3; k++) world.step();
  world.step([], {spawns: spawnEntities(['north.deck'], 3)});
  for (let k = 0; k < 4; k++) world.step();
  const checkpoint = world.checkpoint(), journal = world.journal();
  const refused = (options, pattern) => {
    throws(() => world.step([], options), pattern);
    deepEqual(world.checkpoint(), checkpoint);
    deepEqual(world.journal(), journal);
    equal(world.tick, 8);
  };
  // A generation that is not the one the world holds: an earlier incarnation, or none.
  refused({despawns: [{body: 'north.deck', atTick: 8, generation: 0}]}, /stale body generation/);
  refused({wrenches: [{body: 'north.deck', atTick: 8, generation: 2, force: [1, 0, 0]}]}, /stale body generation/);
  // An identity already used cannot be born again, nor twice in one batch.
  refused({spawns: spawnEntities(['north.deck'], 8)}, /stale host spawn/);
  refused({spawns: [{body: 'south.deck', atTick: 8}, {body: 'south.deck', atTick: 8}]}, /conflicting or stale host spawn/);
  // More births than one tick may carry.
  refused({spawns: Array.from({length: 33}, () => ({body: 'south.deck', atTick: 8}))}, /host spawns/);
  // The last command of an otherwise valid batch is wrong: nothing of the batch is applied.
  refused({spawns: spawnEntities(['south.deck'], 8), wrenches: [{body: 'north.deck', atTick: 8, force: [5, 0, 0]}],
    despawns: [{body: 'north.deck', atTick: 8, generation: 4}, {body: 'ghost', atTick: 8}]}, /host despawn/);
  refused({spawns: [...spawnEntities(['south.deck'], 8), {body: 'north.mast', atTick: 8}]}, /host spawn/);
  // The world still accepts the valid part afterwards, and resumes its journal.
  equal(world.step([], {spawns: spawnEntities(['south.deck'], 8)}).tick, 9);

  // Cycles never reach a world: a composition that uses itself, and parts that are each other's parent.
  throws(() => createCompositionLibrary([{...cart, uses: [{name: 'self', composition: {id: 'cart', revision: 1}}]}]), /cycle/);
  const looped = structuredClone(document);
  looped.scene.nodes.find(node => node.id === 'north.mast').parent = 'north.flag';
  await rejects(createWorld(looped), TypeError);
  throws(() => resolveNodePoses(looped, world), /cycle/);
  throws(() => spawnEntities(['a', 'a'], 0), /distinct/);
  throws(() => spawnEntities(['a'], 0, {b: {position: [0, 0, 0]}}), /not in the batch/);
  throws(() => spawnEntities(['a'], -1), /atTick/);
});

test('cold replay and restore from a checkpoint give the same receipts and the same poses for every part', async t => {
  const script = tick => tick === 4 ? {spawns: spawnEntities(decks, 4, {'south.deck': {position: [2, 3, 2]}})}
    : tick < 12 ? {wrenches: [{body: 'north.deck', atTick: tick, torque: [0, 4, 1]}]}
      : tick === 30 ? {despawns: [{body: 'south.deck', atTick: 30, generation: 5}]} : {};
  const world = await createWorld(document);
  t.after(() => world.dispose());
  let middle;
  for (let tick = 0; tick < 50; tick++) {
    world.step([], tick < 4 ? {} : script(tick));
    if (world.tick === 20) middle = world.checkpoint();
  }
  const poses = resolveNodePoses(document, world);
  const cold = await createWorld(document);
  t.after(() => cold.dispose());
  for (const row of world.journal()) deepEqual(cold.step(row.commands, {wrenches: row.wrenches, despawns: row.despawns, spawns: row.spawns}), row);
  deepEqual(cold.checkpoint(), world.checkpoint());
  deepEqual(resolveNodePoses(document, cold), poses);
  const resumed = await createWorld(document, {snapshot: middle});
  t.after(() => resumed.dispose());
  equal(resumed.tick, 20);
  deepEqual(resolveNodePoses(document, resumed).absent, [], 'both carts are in the restored world');
  for (let tick = 20; tick < 50; tick++) deepEqual(resumed.step([], script(tick)), world.journal()[tick]);
  deepEqual(resolveNodePoses(document, resumed), poses);
  deepEqual(poses.absent, ['south.deck']);
});

test('the supported limit is 256 bodies and 32 births per tick; cost is reported for 1, 100 and 256 entities', async t => {
  const crowd = count => ({format: 'this.world/1', scene: {version: '2', nodes: [
    {id: 'floor', position: [0, -.1, 0], primitive: {kind: 'box', width: 80, height: .2, depth: 80}},
    ...Array.from({length: count}, (_, i) => ({id: 'e' + i, position: [(i % 16) * 2 - 16, .3, Math.floor(i / 16) * 2 - 16], primitive: {kind: 'box', width: .5, height: .5, depth: .5}})),
  ]}, simulation: {bodies: [
    {id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [40, .1, 40]}},
    ...Array.from({length: count}, (_, i) => ({id: 'e' + i, mode: 'dynamic', activation: 'host', shape: {kind: 'box', halfExtents: [.25, .25, .25]}})),
  ]}});
  const report = [];
  for (const count of [1, 100, 255]) {
    const source = crowd(count), world = await createWorld(source), ids = source.simulation.bodies.slice(1).map(body => body.id);
    try {
      // Births are bounded per tick: 255 entities need eight ticks.
      for (let from = 0; from < ids.length; from += 32) world.step([], {spawns: spawnEntities(ids.slice(from, from + 32), world.tick)});
      equal(resolveNodePoses(source, world).nodes.length, count + 1);
      const started = performance.now();
      for (let k = 0; k < 30; k++) world.step();
      report.push(`${count + 1} bodies: ${((performance.now() - started) / 30).toFixed(2)} ms per tick, checkpoint ${checkpointBytes(world.checkpoint()).total} bytes`);
    } finally { world.dispose(); }
  }
  t.diagnostic(report.join('; ') + ' (this machine, not a qualified profile)');
  // A scene holds 256 nodes and a world 256 bodies, floor included: one more entity is refused before any world exists.
  await rejects(createWorld(crowd(256)), /at most 256/);
  const bodies = crowd(255);
  bodies.scene.nodes.pop();
  bodies.simulation.bodies.push({id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [1, 1, 1]}});
  await rejects(createWorld(bodies), TypeError);
});
