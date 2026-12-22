import {deepEqual, equal, notDeepEqual, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {COMPOSITION_FORMAT, createCompositionLibrary} from '@this-rs/3d/compositions';
import {assemblyOf, describeAssemblies, describeInstances, despawnAssembly, despawnEntities, despawnInstances, spawnAssembly, spawnEntities, spawnInstances} from '@this-rs/3d/entities';
import {createWorld} from '@this-rs/3d/world';

// A lamp hinged on a fixed gantry, and a cab pulling a trailer: three
// reserved bodies, two joints, two assemblies. Nothing of them is in the
// world until the host asks for it.
const box = (width, height, depth) => ({kind: 'box', width, height, depth});
const solid = ({width, height, depth}) => ({kind: 'box', halfExtents: [width / 2, height / 2, depth / 2]});
const floor = box(40, .2, 40), beam = box(.2, .2, .2), bar = box(.1, 1, .1), cab = box(.8, .4, .5), trailer = box(1, .3, .5), crate = box(.3, .3, .3);
const document = {format: 'this.world/1', scene: {version: '2', nodes: [
  {id: 'floor', position: [0, -.1, 0], primitive: floor},
  {id: 'gantry', position: [0, 4.2, 0], primitive: beam},
  {id: 'lamp', position: [0, 3.5, 0], primitive: bar},
  {id: 'cab', position: [6, .25, 0], primitive: cab},
  {id: 'trailer', position: [4.8, .25, 0], primitive: trailer},
  {id: 'crate', position: [-6, 1, 0], primitive: crate},
]}, simulation: {bodies: [
  {id: 'floor', mode: 'fixed', shape: solid(floor)}, {id: 'gantry', mode: 'fixed', shape: solid(beam)},
  ...[['lamp', bar], ['cab', cab], ['trailer', trailer], ['crate', crate]].map(([id, p]) => ({id, mode: 'dynamic', activation: 'host', shape: solid(p)})),
], joints: [
  {kind: 'revolute', a: 'gantry', b: 'lamp', anchorA: [0, -.2, 0], anchorB: [0, .5, 0], axisA: [0, 0, 1], axisB: [0, 0, 1]},
  {a: 'cab', b: 'trailer', anchorA: [-.6, 0, 0], anchorB: [.6, 0, 0]},
]}};
const spinZ = angle => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
// The lamp turned about its hinge, 0.5 m above its centre.
const swung = angle => ({position: [Math.sin(angle) * .5, 4 - Math.cos(angle) * .5, 0], rotation: spinZ(angle)});
const rotate = ([x, y, z, w], [a, b, c]) => { // q · v · q⁻¹
  const ix = w * a + y * c - z * b, iy = w * b + z * a - x * c, iz = w * c + x * b - y * a, iw = -x * a - y * b - z * c;
  return [ix * w - iw * x - iy * z + iz * y, iy * w - iw * y - iz * x + ix * z, iz * w - iw * z - ix * y + iy * x];
};
const gap = (world, joint) => {
  const at = (id, anchor) => { const {position, rotation} = world.pose(id), v = rotate(rotation, anchor); return position.map((p, k) => p + v[k]); };
  const a = at(joint.a, joint.anchorA), b = at(joint.b, joint.anchorB);
  return Math.hypot(...a.map((v, k) => v - b[k]));
};
const make = async (t, options, source = document) => {
  const world = await createWorld(source, options);
  t.after(() => world.dispose());
  return world;
};

test('reserved bodies linked by joints are one assembly, described from the document', () => {
  deepEqual(describeAssemblies(document), [
    {bodies: ['lamp'], joints: [0], anchors: ['gantry']},
    {bodies: ['cab', 'trailer'], joints: [1], anchors: []},
  ]);
  equal(assemblyOf(document, 'trailer').bodies.length, 2);
  equal(assemblyOf(document, 'crate'), undefined);
  // A chain through several joints is one assembly; a shared fixed body does not make one.
  const more = structuredClone(document);
  more.scene.nodes.push({id: 'second', position: [3.6, .25, 0], primitive: trailer}, {id: 'sign', position: [.3, 4.2, 0], primitive: beam});
  more.simulation.bodies.push({id: 'second', mode: 'dynamic', activation: 'host', shape: solid(trailer)}, {id: 'sign', mode: 'dynamic', activation: 'host', shape: solid(beam)});
  more.simulation.joints.push({a: 'second', b: 'trailer', anchorA: [.6, 0, 0], anchorB: [-.6, 0, 0]}, {a: 'gantry', b: 'sign', anchorA: [.15, 0, 0], anchorB: [-.15, 0, 0]});
  deepEqual(describeAssemblies(more).map(row => [row.bodies.join('+'), row.joints.join('+')]), [['lamp', '0'], ['cab+second+trailer', '1+2'], ['sign', '3']]);
});

test('an assembly is born with its joint in one tick, swings like the pendulum it is, and leaves in one tick', async t => {
  const world = await make(t), free = await make(t, {}, (({joints, ...simulation}) => ({...document, simulation}))(document.simulation));
  for (let k = 0; k < 5; k++) { world.step(); free.step(); }
  equal(world.jointState(0), undefined);
  // One batch: the lamp a quarter radian away from the vertical, the cab and its trailer turned and moved as one thing.
  const turn = [0, Math.sin(.4), 0, Math.cos(.4)];
  const spawns = [...spawnAssembly(document, 'lamp', 5, swung(.25)), ...spawnAssembly(document, 'cab', 5, {position: [0, .25, 5], rotation: turn})];
  deepEqual(spawns.map(row => row.body), ['lamp', 'cab', 'trailer']);
  const behind = rotate(turn, [-1.2, 0, 0]).map((v, k) => v + [0, .25, 5][k]);
  ok(spawns[2].position.every((v, k) => Math.abs(v - behind[k]) < 1e-12), 'the trailer follows the cab');
  const born = world.step([], {spawns});
  free.step([], {spawns});
  deepEqual(born.spawned.map(row => [row.id, row.tick]), [['cab', 6], ['lamp', 6], ['trailer', 6]]);
  ok(Math.abs(world.jointState(0).angle - .25) < 1e-6 && Math.abs(world.jointState(0).angularVelocity) < 1e-6);
  ok(gap(world, document.simulation.joints[0]) < 1e-6 && gap(world, document.simulation.joints[1]) < 1e-6);

  // Independent oracle: a uniform bar hung by its end, θ'' = -(g·d / (I/m)) sin θ, integrated finely.
  const inertia = (1 + .01) / 12 + .25, rate = 9.81 * .5 / inertia;
  let theta = .25, omega = 0;
  const swing = dt => {
    const f = ([a, b]) => [b, -rate * Math.sin(a)], y = [theta, omega], k1 = f(y), k2 = f(y.map((v, i) => v + dt / 2 * k1[i])),
      k3 = f(y.map((v, i) => v + dt / 2 * k2[i])), k4 = f(y.map((v, i) => v + dt * k3[i]));
    [theta, omega] = y.map((v, i) => v + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
  };
  let worstAngle = 0, worstGap = 0, reversals = 0, sign = 0;
  for (let k = 0; k < 240; k++) {
    // For a second the cab is pulled away from its trailer: only the joint brings the trailer along.
    for (const each of [world, free])
      each.step([], {wrenches: k < 60 ? [{body: 'cab', atTick: each.tick, force: rotate(each.pose('cab').rotation, [2.2, 0, 0])}] : []});
    for (let i = 0; i < 10; i++) swing(1 / 600);
    const {angle} = world.jointState(0);
    worstAngle = Math.max(worstAngle, Math.abs(angle - theta));
    worstGap = Math.max(worstGap, ...document.simulation.joints.map(joint => gap(world, joint)));
    if (sign && Math.sign(angle) !== sign) reversals++;
    sign = Math.sign(angle);
  }
  t.diagnostic(`4 s: the lamp stays within ${worstAngle.toFixed(4)} rad of the pendulum, the joints within ${(worstGap * 1000).toFixed(2)} mm`);
  // The ball joint of the pinned backend gives a little under a pull of 7 m/s².
  ok(worstAngle < .005 && worstGap < .006 && reversals >= 4, `${worstAngle} rad, ${worstGap} m, ${reversals} reversals`);
  // The same batch in a document without joints: the lamp falls to the floor and the trailer stays behind.
  ok(free.pose('lamp').position[1] < 1, 'without its joint the lamp falls');
  ok(gap(free, document.simulation.joints[1]) > 1, 'without its joint the trailer is left behind');

  // Retired as a block, bound to the generation of its birth; the crate that was never born is not concerned.
  const [x, , z] = world.pose('trailer').position;
  equal(world.raycast({origin: [x, 3, z], direction: [0, -1, 0], maxDistance: 9}).id, 'trailer');
  const retire = [...despawnAssembly(world, document, 'trailer', world.tick), ...despawnAssembly(world, document, 'lamp', world.tick)];
  deepEqual(retire.map(row => [row.body, row.generation]), [['cab', 6], ['trailer', 6], ['lamp', 6]]);
  const gone = world.step([], {despawns: retire});
  deepEqual(gone.despawned.map(row => [row.id, row.reason, row.tick]), [['cab', 'host-request', 247], ['lamp', 'host-request', 247], ['trailer', 'host-request', 247]]);
  equal(world.jointState(0), undefined);
  equal(world.raycast({origin: [x, 3, z], direction: [0, -1, 0], maxDistance: 9}).id, 'floor');
});

test('a born assembly moves bit for bit like the same one written in the document', async t => {
  const spawns = [...spawnAssembly(document, 'lamp', 0, swung(.3)), ...spawnAssembly(document, 'cab', 0, {position: [0, .4, 5], rotation: [0, .28, 0, .96]})];
  const authored = structuredClone(document), {bodies} = authored.simulation;
  for (const {body, position, rotation} of spawns) Object.assign(authored.scene.nodes.find(node => node.id === body), {position, quaternion: rotation});
  // Births enter the world in the order of their names; so do the bodies of this document.
  authored.simulation.bodies = [bodies[0], bodies[1], ...spawns.map(row => row.body).sort().map(id => (({activation, ...body}) => body)(bodies.find(body => body.id === id))), bodies[5]];
  const born = await make(t), twin = await make(t, {}, authored);
  born.step([], {spawns});
  for (let k = 0; k < 240; k++) {
    for (const each of [born, twin]) each.step([], {wrenches: k < 60 ? [{body: 'cab', atTick: each.tick, force: [2, 0, 1], torque: [0, .1, 0]}] : []});
    for (const id of ['cab', 'lamp', 'trailer']) deepEqual(born.pose(id), twin.pose(id), id + ' at step ' + k);
  }
  ok(Math.hypot(...born.pose('cab').position.map((v, k) => v - spawns[1].position[k])) > .5, 'it did move');
});

test('half an assembly, one that is not assembled and a batch refused at its end leave checkpoint and journal identical', async t => {
  const world = await make(t);
  world.step();
  const spawn = (body, more) => ({body, atTick: world.tick, ...more});
  const unchanged = (options, reason) => {
    const checkpoint = world.checkpoint(), journal = world.journal();
    throws(() => world.step([], options), reason);
    deepEqual(world.checkpoint(), checkpoint);
    deepEqual(world.journal(), journal);
  };
  unchanged({spawns: [spawn('cab')]}, /cab is jointed to trailer, which is not born with it/);
  unchanged({spawns: [spawn('crate'), spawn('lamp'), spawn('trailer')]}, /trailer is jointed to cab/);
  // Whole, but apart by 2 mm; and a lamp whose hinge would not be horizontal.
  unchanged({spawns: [spawn('cab', {position: [6.002, .25, 0]}), spawn('trailer')]}, /anchors must initially meet/);
  unchanged({spawns: [spawn('lamp', {rotation: [Math.sin(.05), 0, 0, Math.cos(.05)]})]}, /axes must initially align/);
  // Everything is right but the last thing asked.
  const all = () => spawnEntities(['cab', 'lamp', 'trailer'], world.tick);
  unchanged({spawns: [...all(), spawn('floor')]}, /host spawn/);
  unchanged({spawns: all(), wrenches: [{body: 'crate', atTick: world.tick, force: [1, 0, 0]}]}, /wrench/);
  unchanged({spawns: all().map((row, k) => k === 2 ? {...row, atTick: 0} : row)}, /host spawn/);
  world.step([], {spawns: all()});
  unchanged({despawns: despawnEntities(world, ['cab'], world.tick)}, /cab is jointed to trailer, which stays/);
  unchanged({despawns: [...despawnEntities(world, ['cab', 'lamp'], world.tick)], spawns: [spawn('crate')]}, /which stays/);
  unchanged({despawns: [...despawnEntities(world, ['cab', 'trailer'], world.tick), {body: 'crate', atTick: world.tick}]}, /host despawn/);
  unchanged({despawns: despawnEntities(world, ['cab', 'trailer'], world.tick).map((row, k) => k ? {...row, generation: 1} : row)}, /stale body generation/);
  // Born once: an assembly that left does not come back, whole or not.
  world.step([], {despawns: despawnEntities(world, ['cab', 'trailer'], world.tick)});
  unchanged({spawns: spawnEntities(['cab', 'trailer'], world.tick)}, /host spawn/);
});

test('births and retirements of assemblies replay cold and from every checkpoint of their life', async t => {
  const world = await make(t), saved = [];
  const script = tick => tick === 4 ? {spawns: [...spawnAssembly(document, 'cab', 4, {position: [1, .6, -4], rotation: [0, .6, 0, .8]}), ...spawnAssembly(document, 'lamp', 4, swung(-.4))]}
    : tick > 10 && tick < 40 && tick % 3 === 0 ? {wrenches: [{body: 'cab', atTick: tick, generation: 5, force: [0, 60, 300], torque: [0, 40, 0]}]}
    : tick === 60 ? {despawns: despawnAssembly(world, document, 'cab', 60)}
    : tick === 75 ? {despawns: despawnAssembly(world, document, 'lamp', 75), spawns: spawnEntities(['crate'], 75)} : {};
  for (let tick = 0; tick < 90; tick++) {
    if ([4, 5, 30, 60, 61, 76].includes(tick)) saved.push(world.checkpoint());
    world.step([], script(tick));
  }
  const journal = world.journal(), final = world.checkpoint();
  const replay = async (snapshot, from) => {
    const twin = await make(t, snapshot ? {snapshot} : {});
    equal(twin.tick, from);
    for (const row of journal.slice(from)) {
      const {tick: _tick, commands, wrenches, despawns, spawns} = row;
      const receipt = twin.step(commands, Object.fromEntries(Object.entries({wrenches, despawns, spawns}).filter(([, value]) => value)));
      deepEqual(receipt, row);
    }
    deepEqual(twin.checkpoint(), final);
  };
  await replay(undefined, 0);
  for (const snapshot of saved) await replay(structuredClone(snapshot), snapshot.physics.tick);
  // Not vacuous: the joint is part of what is compared.
  notDeepEqual(saved[2].physics.bytes ?? saved[2].physics, saved[1].physics.bytes ?? saved[1].physics);
});

test('a composition that holds a joint is born and retired as an instance, joint included', async t => {
  const rig = {format: COMPOSITION_FORMAT, id: 'rig', revision: 1,
    nodes: [{id: 'cab', primitive: cab}, {id: 'trailer', position: [-1.2, 0, 0], primitive: trailer}],
    bodies: ['cab', 'trailer'].map(node => ({node, mode: 'dynamic', collider: 'exact', activation: 'host'})),
    joints: [{a: 'cab', b: 'trailer', anchorA: [-.6, 0, 0], anchorB: [.6, 0, 0]}]};
  const base = {format: 'this.world/1', scene: {version: '2', nodes: [document.scene.nodes[0]]}, simulation: {bodies: [document.simulation.bodies[0]]}};
  const {document: town, instances} = createCompositionLibrary([rig]).instantiate(base, ['east', 'west'].map((name, k) => ({name, composition: {id: 'rig', revision: 1}, placement: [3 - 6 * k, .25, 0]})));
  const world = await make(t, {}, town);
  world.step([], {spawns: spawnInstances(town, instances, ['east', 'west'], 0, {west: [0, 0, 2]})});
  for (let k = 0; k < 60; k++) world.step([], {wrenches: [{body: 'east.cab', atTick: world.tick, force: [2, 0, 0]}]});
  deepEqual(describeInstances(town, instances, world).map(row => row.state), ['whole', 'whole']);
  ok(world.pose('east.trailer').position[0] > 1.9 && gap(world, town.simulation.joints[0]) < .006, 'the trailer followed: ' + world.pose('east.trailer').position + ', ' + gap(world, town.simulation.joints[0]));
  throws(() => world.step([], {despawns: despawnInstances(world, town, instances, ['east'], world.tick).slice(1)}), /which stays/);
  world.step([], {despawns: despawnInstances(world, town, instances, ['east'], world.tick)});
  deepEqual(describeInstances(town, instances, world).map(row => row.state), ['absent', 'whole']);
});

test('what is left of an assembly after a loss can be retired; a joint never outlives an end', async t => {
  // Over the edge of a small ground, trailer down: the world removes what falls 4 m below, trailer first.
  const island = structuredClone(document);
  island.simulation.terrain = {vertices: [-9, 0, -9, -9, 0, 9, 9, 0, 9, 9, 0, -9], triangles: [0, 1, 2, 0, 2, 3]};
  const world = await make(t, {}, island);
  world.step([], {spawns: spawnAssembly(island, 'cab', 0, {position: [30, 3, 0], rotation: spinZ(Math.PI / 2)})});
  let lost;
  for (let k = 0; k < 200 && !lost; k++) lost = world.step().despawned.find(row => row.reason === 'below-world');
  equal(lost.id, 'trailer');
  ok(world.pose('cab'));
  const twin = await make(t, {snapshot: world.checkpoint()}, island);
  for (const each of [world, twin]) {
    const retire = despawnAssembly(each, document, 'cab', each.tick);
    deepEqual(retire.map(row => row.body), ['cab']);
    each.step([], {despawns: retire});
  }
  deepEqual(twin.checkpoint(), world.checkpoint());
});

test('a document cannot joint a reserved body to one that moves or comes and goes; a forged checkpoint is refused', async t => {
  const altered = mutate => { const copy = structuredClone(document); mutate(copy, copy.simulation.bodies.find(body => body.id === 'gantry')); return createWorld(copy).then(world => world.dispose()); };
  await rejects(altered((copy, gantry) => { gantry.mode = 'dynamic'; }), /Invalid joint/);
  await rejects(altered((copy, gantry) => { gantry.mode = 'kinematic'; }), /Invalid joint/);
  await rejects(altered((copy, gantry) => { gantry.activation = 'streamed'; }), /Invalid joint/);
  await rejects(altered((copy, gantry) => { gantry.sensor = true; }), /Invalid joint/);
  await rejects(altered(copy => { copy.simulation.joints[1].anchorB = [.61, 0, 0]; }), /anchors must initially meet/);
  // Thirty-three bodies in one chain could never be born in one tick.
  await rejects(altered(copy => {
    for (let k = 0; k < 33; k++) {
      copy.scene.nodes.push({id: 'link-' + k, position: [k * .4 - 6, 6, 0], primitive: crate});
      copy.simulation.bodies.push({id: 'link-' + k, mode: 'dynamic', activation: 'host', shape: solid(crate)});
      if (k) copy.simulation.joints.push({a: 'link-' + (k - 1), b: 'link-' + k, anchorA: [.2, 0, 0], anchorB: [-.2, 0, 0]});
    }
  }), /births of one tick/);

  const world = await make(t);
  world.step([], {spawns: spawnEntities(['cab', 'trailer'], 0)});
  world.step();
  const forged = (snapshot, edit) => { const copy = structuredClone(snapshot); edit(copy); return createWorld(document, {snapshot: copy}).then(other => other.dispose()); };
  const live = world.checkpoint();
  await rejects(forged(live, copy => { copy.spawned.find(row => row.id === 'trailer').tick = 2; }), /assembly/);
  // The same bodies at the same places, from a document whose joint is not there: one joint short.
  const free = await make(t, {}, (({joints, ...simulation}) => ({...document, simulation}))(document.simulation));
  free.step([], {spawns: spawnEntities(['cab', 'trailer'], 0)});
  await rejects(forged(free.checkpoint(), copy => { copy.source = live.source; }), /joint set/);
  world.step([], {despawns: despawnAssembly(world, document, 'cab', world.tick)});
  await forged(world.checkpoint(), () => {});
});
