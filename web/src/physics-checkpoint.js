import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {admitPhysicsCheckpoint,CHECKPOINT_STATE_CODEC} from './checkpoint-migration.js';

// The raw world owns Rapier bodies. These records bind stable application IDs
// to restored handles. Game saves and the neural policy have separate formats.
export const CHECKPOINT_FORMAT = 'metagochi.physics/2';

export function assertPhysicsCheckpointProducer(saved,mode) {
  return admitPhysicsCheckpoint(saved,mode);
}

export function capturePhysics(physics) {
  const pets = Array.from(physics.pets, ([key, pet]) => ({
    key, body: pet.body.handle, collider: pet.collider.handle,
    radius: pet.radius, height: pet.height
  }));
  const props = Array.from(physics.props, ([key, item]) => ({
    key, body: item.body.handle, kind: item.kind, radius: item.radius, ...(item.apron ? {apron: item.apron} : {})
  }));
  const constraints = physics.constraints.map(({anchor, top, bell}) => ({
    anchor: anchor.handle, top: top.handle, bell: bell.handle
  }));
  const terrainTiles = Array.from(physics.terrainTiles, ([key, tile]) => ({
    key, collider: tile.collider.handle, cells: tile.cells, size: tile.size, origin: [...tile.origin], ...(tile.apron ? {apron: tile.apron} : {})
  }));
  return {
    format: CHECKPOINT_FORMAT, producer: CHECKPOINT_PRODUCER, stateCodec: CHECKPOINT_STATE_CODEC, bytes: physics.world.takeSnapshot(),
    tick: physics.tickCount, floor: physics.floorCollider.handle, pets, props, constraints, terrainTiles,
    ...(physics.origin.some(Boolean) ? {origin: [...physics.origin]} : {})
  };
}

export function bindCheckpoint(physics, saved) {
  const world = physics.world;
  function body(handle) {
    const result = world.getRigidBody(handle);
    if (!result) throw new Error('Missing rigid body in physics checkpoint');
    return result;
  }
  function collider(handle) {
    const result = world.getCollider(handle);
    if (!result) throw new Error('Missing collider in physics checkpoint');
    return result;
  }
  physics.floorCollider = collider(saved.floor);
  for (const pet of saved.pets) {
    const shape = collider(pet.collider);
    if (shape.parent()?.handle !== pet.body) throw new Error('Pet collider belongs to a different body');
    physics.pets.set(pet.key, {
      radius: pet.radius, height: pet.height, body: body(pet.body), collider: shape
    });
  }
  for (const item of saved.props) {
    const bound = body(item.body);
    physics.props.set(item.key, {id: item.key, kind: item.kind, radius: item.radius, body: bound, still: bound.isFixed(), ...(item.apron ? {apron: item.apron} : {})});
  }
  for (const tile of saved.terrainTiles ?? []) {
    const shape = collider(tile.collider);
    physics.terrainTiles.set(tile.key, {collider: shape, cells: tile.cells, size: tile.size, origin: [...tile.origin], ...(tile.apron ? {apron: tile.apron} : {})});
    physics.terrainHandles.add(shape.handle);
  }
  physics.constraints = saved.constraints.map(c => ({anchor: body(c.anchor), top: body(c.top), bell: body(c.bell)}));
  physics.tickCount = saved.tick;
  if (saved.origin !== undefined) physics.origin = Object.freeze([...saved.origin]);
}
