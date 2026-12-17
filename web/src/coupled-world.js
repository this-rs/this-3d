import {createWorld} from './world.js';
import {assertWorldCheckpointProducer} from './world-checkpoint.js';
import {createFieldGrid, record} from './field-grid.js';
import {createSchool} from './school.js';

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
  return (world, grid) => {
    const members = [];
    for (const id of ids) {
      const state = world.rigidBodyKinematics(id);
      if (!state) continue; // despawned
      const gradient = grid.sample(state.centerOfMass)?.gradient ?? [0, 0, 0];
      members.push({state, gradient});
    }
    return steer(members);
  };
}

// A single authority owns both clocks. No public reference can advance only
// the rigid world, or alter the field behind an actor's back.
export async function createCoupledWorld(source, {wasm, snapshot, journalLimit, assetCatalog, checkpointMigration} = {}) {
  const document = structuredClone(source);
  record(document, ['format', 'world', 'field', 'school'], 'coupled document');
  if (document.format !== COUPLED_FORMAT) throw new TypeError('Invalid coupled format');
  const {world: scene, field, school} = document;
  const sourceKey = JSON.stringify([field, school]);
  if (snapshot !== undefined) {
    if (snapshot?.format !== SNAPSHOT) throw new TypeError('Invalid coupled snapshot');
    assertWorldCheckpointProducer(snapshot.world,checkpointMigration);
    if (snapshot.source !== sourceKey || snapshot.tick !== snapshot.world.physics.tick)
      throw new TypeError('Coupled snapshot source or tick mismatch');
    snapshot = structuredClone(snapshot);
  }
  const {bodies = [], actors = []} = scene.simulation ?? {};
  const steer = bindSchool(school, bodies);
  const entities = new Set([...bodies, ...actors].map(e => e.id));
  const grid = await createFieldGrid(field, entities, wasm, snapshot);
  const world = await createWorld(scene, {snapshot: snapshot?.world, journalLimit, assetCatalog, checkpointMigration});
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
    // Explicit host commands take precedence for exactly one tick. Leave
    // duplicates and invalid wrenches intact for World's admission checks.
    const manual = new Set(wrenches.map(w => w?.body));
    const auto = steer(world, grid).filter(w => !manual.has(w.body));
    grid.stage(world.pose);
    const receipt = world.step(commands, {wrenches: [...wrenches, ...auto]});
    grid.commit(); // fixed-size copy, only after World accepted the entire batch
    return receipt;
  }
  return {
    get tick() { return world.tick; },
    get journalStartTick() { return world.journalStartTick; },
    actor: world.actor, pose: world.pose, rigidBodyKinematics: world.rigidBodyKinematics,
    pointSpring: world.pointSpring, raycast: world.raycast, overlapSphere: world.overlapSphere,
    sweepSphere: world.sweepSphere, removal: world.removal, journal: world.journal,
    step,
    sample(point) { live(); return grid.sample(point); },
    totals() { live(); return grid.totals(); },
    values() { live(); return grid.values(); },
    checkpoint() {
      live();
      return {format: SNAPSHOT, tick: world.tick, source: sourceKey, kernel: grid.hash,
        values: Array.from(grid.values()), world: world.checkpoint()};
    },
    dispose() {
      if (stepping) throw new Error('Coupled step in progress');
      if (disposed) return;
      disposed = true;
      world.dispose();
    },
  };
}
