import {deepEqual, equal, notEqual, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {checkpointBytes} from '../support/checkpoint-size.mjs';
import {despawnEntities, resolveNodePoses, spawnEntities} from '@this-rs/3d/entities';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';

// The document reserves one crate with a label on it. Everything else that
// falls into this world bears a name the document never mentions.
const box = (width, height, depth) => ({kind: 'box', width, height, depth});
const solid = ({width, height, depth}) => ({kind: 'box', halfExtents: [width / 2, height / 2, depth / 2]});
const floor = box(60, .2, 60), crate = box(.4, .4, .4), pad = box(2, 2, 2), bar = box(.1, 1, .1), cell = box(1, .2, 1);
const document = {format: 'this.world/1', scene: {version: '2', nodes: [
  {id: 'floor', position: [0, -.1, 0], primitive: floor},
  {id: 'pad', position: [0, 1, 0], primitive: pad},
  {id: 'crate', position: [0, 3, 0], quaternion: [0, .6, 0, .8], primitive: crate},
  {id: 'label', parent: 'crate', position: [0, .3, 0], primitive: {kind: 'quad', width: .2, height: .1}},
  {id: 'left', position: [8, 1, 0], primitive: bar}, {id: 'right', position: [8, 2, 0], primitive: bar},
  {id: 'cell', position: [12, 0, 0], primitive: cell},
  {id: 'watcher', position: [4, 0, 0], primitive: {kind: 'sphere', radius: .3}},
]}, simulation: {bodies: [
  {id: 'floor', mode: 'fixed', shape: solid(floor)}, {id: 'pad', mode: 'fixed', sensor: true, shape: solid(pad)},
  {id: 'crate', mode: 'dynamic', activation: 'host', shape: solid(crate)},
  {id: 'left', mode: 'dynamic', activation: 'host', shape: solid(bar)}, {id: 'right', mode: 'dynamic', activation: 'host', shape: solid(bar)},
  {id: 'cell', mode: 'fixed', activation: 'streamed', shape: solid(cell)},
], joints: [{a: 'left', b: 'right', anchorA: [0, .5, 0], anchorB: [0, -.5, 0]}], actors: [{id: 'watcher'}]}};
const make = async (t, options, source = document) => {
  const world = await createWorld(source, options);
  t.after(() => world.dispose());
  return world;
};
const like = (world, id, more) => ({body: id, like: 'crate', atTick: world.tick, ...more});

test('an identity the document does not name is admitted into a running world, with a generation, and is a body like any other', async t => {
  const world = await make(t);
  for (let k = 0; k < 7; k++) world.step();
  equal(world.pose('parcel-17'), undefined);
  const born = world.step([], {spawns: [like(world, 'parcel-17', {position: [0, 1.5, 0]}), like(world, 'parcel-3', {position: [3, .2, 0], rotation: [0, 0, 0, 1]})]});
  deepEqual(born.spawned, [{id: 'parcel-17', tick: 8, like: 'crate', position: [0, 1.5, 0]}, {id: 'parcel-3', tick: 8, like: 'crate', position: [3, Math.fround(.2), 0]}]);
  deepEqual(world.admitted(), [{id: 'parcel-17', like: 'crate', generation: 8}, {id: 'parcel-3', like: 'crate', generation: 8}]);
  // Seen by a sensor on its first tick, by a ray, by an actor and by the host.
  deepEqual(born.sensorEvents, [{sensor: 'pad', body: 'parcel-17', kind: 'enter'}]);
  equal(world.raycast({origin: [3, 5, 0], direction: [0, -1, 0], maxDistance: 9}).id, 'parcel-3');
  equal(world.raycast({origin: [3, 5, 0], direction: [0, -1, 0], maxDistance: 9, excludeBodyIds: ['parcel-3']}).id, 'floor');
  deepEqual(world.actor('watcher').observe().visible.map(row => row.id), ['pad', 'parcel-17', 'parcel-3']);
  deepEqual(world.rigidBodyReference('parcel-3'), {body: 'parcel-3', generation: 8});
  ok(Math.abs(world.rigidBodyKinematics('parcel-3').mass - .064) < 1e-6, 'the mass of its model');
  // Its parts are those of its model, named after it.
  const placed = resolveNodePoses(document, world), at = Object.fromEntries(placed.nodes.map(node => [node.id, node]));
  deepEqual(placed.nodes.map(node => node.id).slice(-4), ['parcel-17', 'parcel-17/label', 'parcel-3', 'parcel-3/label']);
  deepEqual(placed.absent, ['crate', 'left', 'right', 'cell']);
  equal(at['parcel-3/label'].entity, 'parcel-3');
  ok(at['parcel-3/label'].position.every((v, k) => Math.abs(v - [3, .5, 0][k]) < 1e-6));

  // Pushed out of the sensor, then retired: it answers to its generation only.
  throws(() => world.step([], {wrenches: [{body: 'parcel-17', atTick: world.tick, generation: 7, force: [1, 0, 0]}]}), /stale body generation/);
  let left;
  for (let k = 0; k < 120 && !left; k++) left = world.step([], {wrenches: [{body: 'parcel-17', atTick: world.tick, generation: 8, force: [1, 0, 0]}]}).sensorEvents;
  deepEqual(left, [{sensor: 'pad', body: 'parcel-17', kind: 'exit'}]);
  const gone = world.step([], {despawns: despawnEntities(world, ['parcel-3'], world.tick)});
  deepEqual(gone.despawned.map(row => [row.id, row.reason]), [['parcel-3', 'host-request']]);
  equal(world.pose('parcel-3'), undefined);
  equal(world.removal('parcel-3'), undefined);
  throws(() => world.raycast({origin: [3, 5, 0], direction: [0, -1, 0], maxDistance: 9, excludeBodyIds: ['parcel-3']}), /exclusion/);
  // The name is free again: another life, another generation.
  const back = world.step([], {spawns: [like(world, 'parcel-3')]});
  equal(back.spawned[0].tick, world.tick);
  notEqual(world.rigidBodyReference('parcel-3').generation, 8);
  throws(() => world.step([], {despawns: [{body: 'parcel-3', atTick: world.tick, generation: 8}]}), /stale body generation/);
  ok(world.pose('parcel-3').rotation.every((v, k) => Math.abs(v - [0, .6, 0, .8][k]) < 1e-6), 'born where its model was written');
});

test('it moves bit for bit like the reserved body it copies', async t => {
  const reserved = await make(t), named = await make(t), where = {position: [.1, 2.4, -.2], rotation: [.1, .1, .1, Math.sqrt(.97)]};
  reserved.step([], {spawns: [{body: 'crate', atTick: 0, ...where}]});
  named.step([], {spawns: [like(named, 'thing', where)]});
  let turned = 0;
  for (let k = 0; k < 300; k++) {
    const a = reserved.step([], {wrenches: k < 90 ? [{body: 'crate', atTick: reserved.tick, force: [.4, 0, .1]}] : []});
    const b = named.step([], {wrenches: k < 90 ? [{body: 'thing', atTick: named.tick, force: [.4, 0, .1]}] : []});
    const {id: _a, ...first} = reserved.pose('crate'), {id: _b, ...second} = named.pose('thing');
    deepEqual(second, first);
    deepEqual(b.sensorEvents?.map(row => row.kind), a.sensorEvents?.map(row => row.kind));
    turned = Math.max(turned, Math.abs(first.rotation[2]));
  }
  ok(turned > .3, 'it tumbled');
});

test('what cannot be admitted leaves checkpoint and journal identical, whatever else the batch holds', async t => {
  const world = await make(t);
  world.step([], {spawns: [like(world, 'taken')]});
  const refused = (command, reason = /host spawn/) => {
    const checkpoint = world.checkpoint(), journal = world.journal(), bodies = world.admitted();
    throws(() => world.step([], {spawns: [like(world, 'fine', {position: [5, 1, 5]}), command]}), reason);
    deepEqual(world.checkpoint(), checkpoint);
    deepEqual(world.journal(), journal);
    deepEqual(world.admitted(), bodies);
    equal(world.pose('fine'), undefined);
  };
  // Names: of the document, held already, twice in one batch, not a name.
  for (const id of ['floor', 'label', 'crate', 'watcher', 'taken', 'fine', '', 'Parcel', 'a/b', 'a b', 'x'.repeat(65), 7, undefined]) refused(like(world, id));
  // Models: unknown, fixed, half an assembly, a part, itself an admitted identity.
  for (const model of ['nobody', 'floor', 'left', 'label', 'taken', 'watcher', null]) refused({...like(world, 'other'), like: model});
  // A surface comes with a body that is one.
  for (const model of ['crate', 'cell']) refused({...like(world, 'other'), like: model, surface: {kind: 'heights', heights: [0, 0, 0, 0], cells: [1, 1], size: [2, 2]}}, /is not a surface/);
  for (const more of [{atTick: 0}, {atTick: 2}, {position: [0, 1e9, 0]}, {position: [0, NaN, 0]}, {rotation: [0, 0, 0, 2]}]) refused(like(world, 'other', more));
  refused(like(world, 'other', {mass: 3}), /Invalid host spawn/);
  // Thirty-two births a tick, and never more bodies than a document may hold.
  throws(() => world.step([], {spawns: Array.from({length: 33}, (_, k) => like(world, 'n-' + k))}), /exceeds limit/);
  const held = () => 2 + world.admitted().length; // the floor and the sensor
  for (let wave = 0; held() < 256; wave++) {
    const room = Math.min(32, 256 - held());
    world.step([], {spawns: Array.from({length: room}, (_, k) => like(world, `w${wave}-${k}`, {position: [(k % 8) * 2 - 8, 1 + wave, Math.floor(k / 8) * 2 - 4]}))});
  }
  refused(like(world, 'other'), /body budget/);
  // One leaves in the same tick: there is room again.
  world.step([], {despawns: despawnEntities(world, ['taken'], world.tick), spawns: [like(world, 'other')]});
  equal(held(), 256);
});

test('two thousand identities pass through a world whose state does not grow; the run replays cold and from its middle', async t => {
  const run = async () => {
    const world = await make(t, {journalLimit: 0});
    const rows = [], sizes = [];
    let next = 0, middle;
    while (world.tick < 330) {
      const spawns = world.tick < 250 ? Array.from({length: 8}, (_, k) => like(world, 'p-' + (next + k), {position: [k * 1.5 - 6, 1 + (next % 3), (next % 7) - 3]})) : [];
      next += spawns.length;
      const old = world.admitted().filter(row => world.tick - row.generation >= 12).map(row => row.id);
      const receipt = world.step([], {spawns, ...(old.length ? {despawns: despawnEntities(world, old, world.tick)} : {})});
      rows.push(receipt);
      if (world.tick === 100 || world.tick === 240) sizes.push([world.admitted().length, checkpointBytes(world.checkpoint()).total]);
      if (world.tick === 160) middle = world.checkpoint();
    }
    return {world, rows, sizes, middle, next};
  };
  const {world, rows, sizes, middle, next} = await run(), final = world.checkpoint();
  equal(next, 2000);
  deepEqual(world.admitted(), []);
  deepEqual(final.spawned, undefined);
  equal(sizes[0][0], sizes[1][0]);
  ok(Math.abs(sizes[0][1] - sizes[1][1]) < .03 * sizes[0][1], 'checkpoints of ' + sizes.map(([count, bytes]) => count + ' identities: ' + bytes));
  t.diagnostic(`${next} identities, ${sizes[1][0]} at a time: ${sizes[0][1]} bytes at tick 100, ${sizes[1][1]} at tick 240`);
  for (const [snapshot, from] of [[undefined, 0], [middle, 160]]) {
    const twin = await make(t, {journalLimit: 0, ...(snapshot ? {snapshot} : {})});
    for (const row of rows.slice(from)) {
      const receipt = twin.step(row.commands, {...(row.despawns ? {despawns: row.despawns} : {}), ...(row.spawns ? {spawns: row.spawns} : {})});
      deepEqual(receipt, row);
    }
    deepEqual(twin.checkpoint(), final);
  }
});

test('a checkpoint names the admitted identities it holds and nothing it does not', async t => {
  const world = await make(t);
  world.step([], {spawns: [like(world, 'alpha'), ...spawnEntities(['left', 'right'], 0)]});
  world.step();
  const saved = world.checkpoint();
  deepEqual(saved.spawned, [{id: 'alpha', tick: 1, like: 'crate'}, {id: 'left', tick: 1}, {id: 'right', tick: 1}]);
  const twin = await make(t, {snapshot: saved});
  deepEqual(twin.admitted(), world.admitted());
  deepEqual(twin.checkpoint(), saved);
  const forged = edit => { const copy = structuredClone(saved); edit(copy.spawned, copy); return createWorld(document, {snapshot: copy}).then(other => other.dispose()); };
  const reasons = /snapshot birth|Snapshot body set|snapshot tombstone/;
  await rejects(forged(rows => { rows[0].like = 'left'; }), reasons);
  await rejects(forged(rows => { rows[0].like = 'cell'; }), reasons);
  await rejects(forged(rows => { rows[0].like = 'nobody'; }), reasons);
  await rejects(forged(rows => { delete rows[0].like; }), reasons);
  await rejects(forged(rows => { rows[0].id = 'beta'; }), reasons);
  await rejects(forged(rows => { rows[0].id = 'label'; }), reasons);
  await rejects(forged(rows => { rows.shift(); }), reasons);
  await rejects(forged(rows => { rows.push({...rows[0]}); }), reasons);
  await rejects(forged(rows => { rows.push({id: 'ghost', tick: 1, like: 'crate'}); }), reasons);
  await rejects(forged((rows, copy) => { copy.despawned.push({id: 'alpha', tick: 1, reason: 'below-world', position: [0, 0, 0]}); }), reasons);
  // The document itself is what it was: an admitted identity never enters it.
  validateWorldDocument(document);
  equal(JSON.parse(saved.source).scene.nodes.some(node => node.id === 'alpha'), false);
});
