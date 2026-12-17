import {advanceFrame, MOTION_STEP, PhysicsWorld, SceneMotion, planCheckpointMigration, ACCEPT_PHYSICS_CHANGE, migrateTrustedCheckpoint} from '@this-rs/3d';

export const JOURNAL_FORMAT = 'this.3d.lab.journal/2';
export const CHECKPOINT_FORMAT = 'this.3d.lab.checkpoint/3';

const CAPSULE_FOOT_OFFSET = 0.22;
const WAYPOINT_RADIUS = 0.16;
const GRAVITY = 9.81;
const WORLD_OPTIONS = {radius: 11.5};
const zero = [0, 0];
const finitePair = (pair) => Array.isArray(pair) && pair.length === 2
  && Number.isFinite(pair[0]) && Number.isFinite(pair[1]);

function near(position, [x, y, z], radius, verticalTolerance) {
  return Math.hypot(position.x - x, position.z - z) <= radius
    && Math.abs(position.y - y) <= verticalTolerance;
}

function feet(actor) {
  const {x, y, z} = actor.pose;
  return {x, y: y - actor.spec.radius - CAPSULE_FOOT_OFFSET, z};
}

function updateRoute(actor) {
  const route = actor.spec.waypoints ?? [];
  const position = feet(actor);
  while (actor.waypoint < route.length && near(position, route[actor.waypoint], WAYPOINT_RADIUS, 0.35)) {
    actor.waypoint++;
  }
  const {position: target, radius, verticalTolerance = 0.35} = actor.spec.goal;
  actor.reached = near(position, target, radius, verticalTolerance);
}

function referenceMove(actor) {
  const via = actor.spec.waypoints?.[actor.waypoint];
  if (!via && actor.reached) return zero;
  const [x, , z] = via ?? actor.spec.goal.position;
  const dx = x - actor.pose.x;
  const dz = z - actor.pose.z;
  const scale = Math.max(Math.hypot(dx, dz), stepDistance(actor));
  return [dx / scale, dz / scale];
}

function stepDistance(actor) {
  return (actor.spec.speed ?? 2.4) * MOTION_STEP;
}

function moveCommand(actor, [x, z]) {
  const scale = stepDistance(actor);
  return {
    id: actor.spec.id,
    dx: x * scale || 0,
    dy: (actor.vy - GRAVITY * MOTION_STEP) * MOTION_STEP,
    dz: z * scale || 0,
  };
}

function spawn(world, scene) {
  for (const obstacle of scene.obstacles) {
    const {id, position, halfExtents, rotation} = obstacle;
    if (rotation) world.addRigidBody(id, {position, rotation, shape: {kind: 'box', halfExtents}, fixed: true});
    else world.addObstacle(id, ...position, ...halfExtents);
  }
  for (const {id, position: [x, y, z], radius} of scene.actors) {
    world.attachActorAtFeet(id, x, y, z, radius);
  }
  // Un instantané au tick 0 doit inclure un pipeline de requêtes déjà prêt,
  // tout comme les instantanés suivant un véritable pas physique.
  world.refreshQueries();
}

// Canonical exact JSON identity, not a short hash or authentication. Array
// order is part of the authored physics/controller contract; object key order
// is not. Non-JSON numeric values must not alias null in a saved signature.
function sceneSignature(scene) {
  const ancestry = new Set();
  function canonical(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
    if (typeof value !== 'object' || ancestry.has(value) ||
      (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)) {
      throw new TypeError('Scène non compatible JSON.');
    }
    ancestry.add(value);
    const normalized = Array.isArray(value)
      ? Array.from(value, canonical)
      : Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    ancestry.delete(value);
    return normalized;
  }
  return JSON.stringify(canonical(scene));
}

function readCheckpoint(scene, signature, saved, checkpointMigration) {
  if (saved?.format !== CHECKPOINT_FORMAT || saved.sceneId !== scene.id || saved.sceneSignature !== signature) {
    throw new TypeError('Instantané incompatible avec cette scène.');
  }
  if(checkpointMigration===undefined) PhysicsWorld.assertCheckpointProducer(saved.physics);
  else {
    if(checkpointMigration!==ACCEPT_PHYSICS_CHANGE)throw new TypeError('Mode de migration invalide.');
    planCheckpointMigration(saved);
  }
  if (!Array.isArray(saved.physics?.bytes) || saved.physics.bytes.length > 64*1024*1024
    || !saved.physics.bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    || !Number.isSafeInteger(saved.physics.tick) || saved.physics.tick < 0 || saved.physics.tick > scene.maxSteps
    || saved.frames?.length !== saved.physics.tick || saved.actors?.length !== scene.actors.length
    || !scene.actors.every(({id}, index) => saved.actors[index]?.id === id
      && saved.trajectories?.[index]?.length === saved.physics.tick + 1)) {
    throw new TypeError('Instantané incompatible avec cette scène.');
  }
  return structuredClone(saved);
}

function prepareTrial(sceneDefinition, checkpoint, journal, checkpointMigration) {
  const scene = structuredClone(sceneDefinition);
  const signature = sceneSignature(scene);
  const saved = checkpoint === undefined ? undefined : readCheckpoint(scene, signature, checkpoint, checkpointMigration);
  if (journal !== undefined && (journal?.format !== JOURNAL_FORMAT || journal.sceneId !== scene.id
    || journal.sceneSignature !== signature || !Array.isArray(journal.frames) || journal.frames.length > scene.maxSteps)) {
    throw new TypeError('Journal incompatible avec cette scène.');
  }
  return {scene, signature, saved, checkpointMigration, journal: journal === undefined ? undefined : structuredClone(journal)};
}

/** Crée un essai après validation de la scène exacte de l'instantané ou du journal. */
export async function createSimulation(sceneDefinition, checkpoint, {journal, checkpointMigration} = {}) {
  return openTrial(prepareTrial(sceneDefinition, checkpoint, journal, checkpointMigration));
}

async function openTrial({scene, signature, saved, checkpointMigration}) {
  const world = saved
    ? await PhysicsWorld.restore({...saved.physics, bytes: Uint8Array.from(saved.physics.bytes)}, WORLD_OPTIONS,{checkpointMigration})
    : await PhysicsWorld.create(WORLD_OPTIONS);
  try {
    if (!saved) spawn(world, scene);
    return createSession(world, scene, signature, saved);
  } catch (error) {
    world.dispose();
    throw error;
  }
}

function createSession(world, scene, signature, saved) {
  const actors = scene.actors.map((spec, index) => ({
    spec,
    pose: {...world.getPosition(spec.id), yaw: saved?.actors[index].yaw ?? 0},
    vy: saved?.actors[index].vy ?? 0,
    blocked: saved?.actors[index].blocked ?? false,
    grounded: saved?.actors[index].grounded ?? world.footContact(spec.id, spec.position[0], spec.position[2]) !== null,
    waypoint: saved?.actors[index].waypoint ?? 0,
    reached: false,
  }));
  for (const actor of actors) updateRoute(actor);
  const byId = new Map(actors.map((actor) => [actor.spec.id, actor]));
  const frames = saved?.frames ?? [];
  const trajectories = new Map(actors.map(({spec: {id}, pose: {x, y, z}}, index) => [
    id, (saved?.trajectories[index] ?? [{x, y, z}]).map(Object.freeze),
  ]));
  const motion = new SceneMotion({pose: actor => actor.pose});
  if (saved && world.tickCount > 0) {
    // Les identités restent stables; SceneMotion interpole par identité de slot.
    const current = actors.map(actor => actor.pose);
    for (const [index, actor] of actors.entries()) actor.pose = saved.actors[index].previousPose;
    motion.capture(actors, (world.tickCount - 1) * MOTION_STEP);
    for (const [index, actor] of actors.entries()) actor.pose = current[index];
  }
  motion.capture(actors, world.tickCount * MOTION_STEP);
  let disposed = false;

  function assertOpen() {
    if (disposed) throw new Error('Cet essai est fermé.');
  }

  function status() {
    if (actors.every(actor => actor.reached)) return 'success';
    if (world.tickCount >= scene.maxSteps || actors.some(actor => actor.pose.y < -4)) return 'failure';
    return 'running';
  }

  function observe() {
    assertOpen();
    return {
      sceneId: scene.id,
      tick: world.tickCount,
      seconds: world.tickCount * MOTION_STEP,
      maxSteps: scene.maxSteps,
      status: status(),
      obstacles: structuredClone(scene.obstacles),
      actors: actors.map(({spec, pose: {x, y, z, yaw}, waypoint, reached, blocked, grounded}) => ({
        id: spec.id, position: {x, y, z}, yaw, radius: spec.radius, waypoint, reached, blocked, grounded,
        goal: structuredClone(spec.goal),
      })),
    };
  }

  function assertTick(tick) {
    assertOpen();
    if (tick !== world.tickCount) throw new RangeError(`Commande au mauvais pas (attendu : ${world.tickCount}).`);
    if (status() !== 'running') throw new Error('Cet essai est terminé.');
  }

  function advance(tick, commands) {
    const frame = advanceFrame(world, commands);
    for (const [index, actor] of actors.entries()) {
      const {id, dx, dy, dz} = commands[index];
      const {grounded, blocked, ceilingHit} = frame.movements[index];
      actor.vy = grounded || ceilingHit ? 0 : dy / MOTION_STEP;
      actor.grounded = grounded;
      actor.blocked = blocked;
      const {x, y, z} = world.getPosition(id);
      actor.pose = {x, y, z, yaw: Math.hypot(dx, dz) > 1e-8 ? Math.atan2(dx, dz) : actor.pose.yaw};
      trajectories.get(id).push(Object.freeze({x, y, z}));
      updateRoute(actor);
    }
    motion.capture(actors, frame.tick * MOTION_STEP);
    frames.push({tick, commands});
    return observe();
  }

  function act(action) {
    if (!action || typeof action !== 'object' || Array.isArray(action)
      || Object.keys(action).some(key => !['tick', 'actorId', 'move'].includes(key))) {
      throw new TypeError('Action JSON attendue : {tick} ou {tick, actorId, move: [x, z]}.');
    }
    const {tick, actorId, move} = action;
    assertTick(tick);
    const scripted = actorId === undefined && move === undefined;
    if (!scripted && (!byId.has(actorId) || !finitePair(move) || Math.hypot(...move) > 1 + 1e-12)) {
      throw new TypeError('Acteur inconnu, ou vecteur de déplacement de longueur supérieure à 1 ou invalide.');
    }
    const commands = actors.map(actor => moveCommand(actor, actor.spec.id === actorId ? move : referenceMove(actor)));
    return advance(tick, commands);
  }

  function replayStep(frame) {
    const {tick, commands} = frame ?? {};
    assertTick(tick);
    // L'ordre définit les slots et doit aussi être préservé dans le journal.
    if (!Array.isArray(commands) || commands.length !== actors.length
      || !actors.every(({spec: {id}}, index) => commands[index]?.id === id
        && [commands[index].dx, commands[index].dy, commands[index].dz].every(Number.isFinite))) {
      throw new TypeError('Le journal doit commander chaque acteur dans l’ordre de la scène.');
    }
    return advance(tick, commands.map(({id, dx, dy, dz}) => ({id, dx: dx || 0, dy: dy || 0, dz: dz || 0})));
  }

  function checkpoint() {
    assertOpen();
    const physics = world.checkpoint();
    const previous = motion.sample(0);
    return {
      format: CHECKPOINT_FORMAT,
      sceneId: scene.id,
      sceneSignature: signature,
      physics: {...physics, bytes: Array.from(physics.bytes)},
      actors: actors.map(({spec, vy, blocked, grounded, waypoint, pose: {yaw}}, index) => {
        const offset = index * 4;
        return {
          id: spec.id, vy, blocked, grounded, waypoint, yaw,
          previousPose: {x: previous[offset], y: previous[offset + 1], z: previous[offset + 2], yaw: previous[offset + 3]},
        };
      }),
      trajectories: structuredClone(Array.from(trajectories.values())),
      frames: structuredClone(frames),
    };
  }

  return {
    observe, act, replayStep, checkpoint,
    get tick() { assertOpen(); return world.tickCount; },
    get status() { assertOpen(); return status(); },
    sample(alpha) {
      assertOpen();
      return motion.sample(alpha);
    },
    trajectory(id, fromTick = 0) {
      assertOpen();
      if (!trajectories.has(id) || !Number.isSafeInteger(fromTick) || fromTick < 0) {
        throw new RangeError('Acteur ou pas de trajectoire inconnu.');
      }
      return trajectories.get(id).slice(fromTick);
    },
    journal() {
      assertOpen();
      return {format: JOURNAL_FORMAT, sceneId: scene.id, sceneSignature: signature, frames: structuredClone(frames)};
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      world.dispose();
    },
  };
}

/** Repart du tick zéro et applique les déplacements effectivement journalisés. */
export async function replaySimulation(scene, journal) {
  if (journal === undefined) throw new TypeError('Journal incompatible avec cette scène.');
  const trial = prepareTrial(scene, undefined, journal);
  const simulation = await openTrial(trial);
  try {
    for (const frame of trial.journal.frames) simulation.replayStep(frame);
    return simulation;
  } catch (error) {
    simulation.dispose();
    throw error;
  }
}

/** Prépare une nouvelle révision sans écraser l'état historique ni rejouer ses règles. */
export async function migrateSimulation(scene, checkpoint, {mode}={}) {
  return migrateTrustedCheckpoint(checkpoint,{mode,restore:(saved,checkpointMigration)=>
    createSimulation(scene,saved,{checkpointMigration})});
}
