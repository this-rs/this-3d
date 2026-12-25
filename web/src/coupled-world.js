import {createWorld, validateWorldDocument} from './world.js';
import {assertWorldCheckpointProducer} from './world-checkpoint.js';
import {createFieldGrid, record} from './field-grid.js';
import {MOTION_STEP} from './motion.js';
import {createSchool} from './school.js';
import {createCouplingNetwork} from './coupling-network.js';
import {worldSide} from './lattice-world.js';
import {detached} from './detached.js';

export const COUPLED_FORMAT = 'this.coupled/1';
const SNAPSHOT = 'this.coupled.snapshot/1';

function bindSchool(school, bodies) {
  if (school === undefined) return () => [];
  record(school, ['bodies', 'config'], 'school');
  const ids = school.bodies;
  const dynamic = new Set(bodies.filter(b => b.mode === 'dynamic').map(b => b.id));
  if (!Array.isArray(ids) || !ids.length || ids.length > 256 || new Set(ids).size !== ids.length ||
      !Array.from(ids).every(id => dynamic.has(id)))
    throw new TypeError('Expected distinct dynamic school bodies');
  const steer = createSchool(school.config);
  return (world, sample) => {
    const members = [];
    for (const id of ids) {
      const state = world.rigidBodyKinematics(id);
      if (!state) continue; // despawned
      const gradient = sample(state.centerOfMass)?.gradient ?? [0, 0, 0];
      members.push({state, gradient});
    }
    return steer(members);
  };
}

// A single authority owns both clocks. No public reference can advance only
// the rigid world, or alter the field behind an actor's back.
export async function createCoupledWorld(source, {wasm, snapshot, journalLimit, assetCatalog, checkpointMigration} = {}) {
  const document = detached(source, 'coupled document');
  record(document, ['format', 'world', 'field', 'school'], 'coupled document');
  if (document.format !== COUPLED_FORMAT) throw new TypeError('Invalid coupled format');
  const {world: scene, field, school} = document;
  const sourceKey = JSON.stringify([field, school]);
  if (snapshot !== undefined) {
    if (snapshot?.format !== SNAPSHOT) throw new TypeError('Invalid coupled snapshot');
    assertWorldCheckpointProducer(snapshot.world,checkpointMigration);
    if (snapshot.source !== sourceKey || snapshot.tick !== snapshot.world.physics.tick)
      throw new TypeError('Coupled snapshot source or tick mismatch');
    snapshot = detached(snapshot, 'coupled snapshot');
  }
  // Looked at before anything of it is read: what follows takes its bodies and its actors as they should be.
  validateWorldDocument(scene, {assetCatalog});
  const {bodies = [], actors = []} = scene.simulation ?? {};
  const steer = bindSchool(school, bodies);
  const entities = new Set([...bodies, ...actors].map(e => e.id));
  const grid = await createFieldGrid(field, entities, wasm, snapshot);
  const world = await createWorld(scene, {snapshot: snapshot?.world, journalLimit, assetCatalog, checkpointMigration});
  // The field and the World as two sides of a network. Bodies give off what the
  // field takes in, and it takes it in where they were. They find their way by
  // it and push the medium back, which nobody computes: what it is given is
  // booked. The World goes last: nothing is published before it has accepted.
  const emission = {id: 'emission/1', reads: ['field', 'bodies'], exchange(_, bodies, dt, intoField, intoBodies) {
    intoBodies[0] -= grid.emit(bodies.place, dt, intoField);
  }};
  const steering = {id: 'steering/1', reads: ['field', 'bodies'], exchange(view, bodies, dt, intoField, intoBodies) {
    // Explicit host commands take precedence for exactly one tick.
    for (const {body, force} of steer(world, view.sample)) if (!bodies.pushed(body)) {
      const k = bodies.find(body);
      for (let c = 0; c < 3; ++c) { intoBodies[3 * k + c] += force[c] * dt; intoField[c] -= force[c] * dt; }
    }
  }};
  const network = createCouplingNetwork({dt: MOTION_STEP, quantities: [{name: 'substance', unit: 'mol'}, {name: 'momentum', unit: 'kg·m/s', components: 3}],
    sides: [grid.side, worldSide(world, {turns: false, gives: ['substance']})],
    links: [{between: ['field', 'world'], quantity: 'substance', law: emission}, {between: ['field', 'world'], quantity: 'momentum', law: steering}]});
  let disposed = false, stepping = false;
  function live() {
    if (disposed) throw new Error('Coupled world disposed');
  }
  function step(commands = [], options = {}) {
    live();
    // A host accessor reading a command must never re-enter the staging banks.
    if (stepping) throw new Error('Coupled step in progress');
    stepping = true;
    try {
      return advance(commands, options);
    } finally {
      stepping = false;
    }
  }
  function advance(input, options) {
    record(options, ['wrenches'], 'coupled step options');
    const {wrenches: forces = []} = options;
    if (!Array.isArray(input) || input.length > 128 ||
        !Array.isArray(forces) || forces.length > 256) throw new TypeError('Invalid coupled input batch');
    // Read host getters once, before arbitration, validation or Rapier mutation.
    const [commands, wrenches] = structuredClone([input, forces]);
    return network.advance(network.tick, {given: {world: {commands, options: {wrenches}}}}).told.world;
  }
  return {
    get tick() { return world.tick; },
    get journalStartTick() { return world.journalStartTick; },
    actor: world.actor, pose: world.pose, rigidBodyKinematics: world.rigidBodyKinematics,
    pointSpring: world.pointSpring, raycast: world.raycast, overlapSphere: world.overlapSphere,
    sweepSphere: world.sweepSphere, removal: world.removal, journal: world.journal,
    step,
    sample(point) { live(); return grid.sample(point, network.peek('field')); },
    totals() { live(); return grid.totals(network.peek('field')); },
    values() { live(); return network.peek('field').slice(); },
    /** What has passed between the field and the World, and what the account of the field missed. */
    exchange() { live(); return network.report(); },
    checkpoint() {
      live();
      return {format: SNAPSHOT, tick: world.tick, source: sourceKey, kernel: grid.hash,
        values: network.side('field'), world: world.checkpoint()};
    },
    dispose() {
      if (stepping) throw new Error('Coupled step in progress');
      if (disposed) return;
      disposed = true;
      world.dispose();
    },
  };
}
