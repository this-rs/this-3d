import {CONTACT_EVENT_LIMIT, DYNAMIC_POSITION_LIMIT, LINEAR_VELOCITY_LIMIT, PhysicsWorld, STATIC_POSITION_LIMIT} from './physics.js';

export {CONTACT_EVENT_LIMIT, DYNAMIC_POSITION_LIMIT, LINEAR_VELOCITY_LIMIT, PhysicsWorld, STATIC_POSITION_LIMIT};

// Resolve all commands against the same world, then advance exactly one tick.
// Check the whole batch first so malformed input cannot queue a partial frame.
export function advanceFrame(physics, commands = []) {
  if (!Array.isArray(commands)) throw new TypeError('commands must be an array');
  const seen = new Set();
  for (const command of commands) {
    if (!command || typeof command !== 'object') throw new TypeError('Expected a movement command');
    const {id, dx, dy, dz} = command;
    if (!physics.pets.has(id)) throw new RangeError('Unknown pet: ' + id);
    if (seen.has(id)) throw new RangeError('Duplicate command for pet: ' + id);
    if (![dx, dy, dz].every(Number.isFinite)) throw new TypeError('Expected finite dx, dy and dz');
    seen.add(id);
  }
  physics.refreshQueries();
  const places = physics.petPlaces(), movements = commands.map(({id, dx, dy, dz}) => ({
    id, ...physics.movePetDelta(id, dx, dy, dz, {places})
  }));
  physics.step();
  return {tick: physics.tickCount, movements};
}

export {ACCEPT_PHYSICS_CHANGE,planCheckpointMigration,migrateTrustedCheckpoint} from './checkpoint-migration.js';
