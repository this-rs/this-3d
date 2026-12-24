import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {admitPhysicsCheckpoint,CHECKPOINT_STATE_CODEC} from './checkpoint-migration.js';
import {sealOf} from './seal.js';

// The raw world owns Rapier bodies. These records bind stable application IDs
// to restored handles. Game saves and the neural policy have separate formats.
export const CHECKPOINT_FORMAT = 'metagochi.physics/2';

export function assertPhysicsCheckpointProducer(saved,mode) {
  return admitPhysicsCheckpoint(saved,mode);
}

// What binds the bytes to the world, in one order whatever that of its names: the same once it was written as text and read again.
const rowsOf = ({tick, floor, pets, props, constraints, terrainTiles = [], origin = [0, 0, 0]}) => JSON.stringify([tick, floor,
  pets.map(({key, body, collider, radius, height}) => [key, body, collider, radius, height]), props.map(({key, body, kind, radius, apron}) => [key, body, kind, radius, apron]),
  constraints.map(({anchor, top, bell}) => [anchor, top, bell]), terrainTiles.map(({key, collider, cells, size, origin, apron}) => [key, collider, cells, size, origin, apron]), origin.map(v => v || 0)]);

const refuse = where => { throw new TypeError('Invalid physics checkpoint: ' + where); };
const finite = Number.isFinite, named = value => typeof value === 'string' && value.length > 0, keyed = value => named(value) || finite(value), whole = (value, least = 0) => Number.isSafeInteger(value) && value >= least, point = value => Array.isArray(value) && value.length === 3 && value.every(finite);
/** Looks at everything that is about to be believed. A host may have named its bodies with numbers. The bytes are the backend's own, and only their seal says whether they are as they were. */
export function readPhysicsCheckpoint(saved) {
  if (!(saved.bytes instanceof Uint8Array)) throw new TypeError('Expected Uint8Array physics checkpoint bytes');
  const rows = (list, name, held, key = row => row.key) => {
    if (!Array.isArray(list)) refuse(name);
    list.forEach((row, k) => { if (row === null || typeof row !== 'object' || !held(row)) refuse(`${name}[${k}]`); });
    if (new Set(list.map(key)).size !== list.length) refuse(name + ': one of them twice');
  };
  if (!whole(saved.tick) || !finite(saved.floor)) refuse('its tick, or its floor');
  rows(saved.pets, 'pets', ({key, body, collider, radius, height}) => keyed(key) && finite(body) && finite(collider) && finite(radius) && radius > 0 && finite(height) && height > 0);
  rows(saved.props, 'props', ({key, body, kind, radius, apron}) => keyed(key) && finite(body) && named(kind) && finite(radius) && radius >= 0 && (apron === undefined || whole(apron)));
  rows(saved.constraints, 'constraints', ({anchor, top, bell}) => [anchor, top, bell].every(finite), row => row.bell);
  if (saved.terrainTiles !== undefined) rows(saved.terrainTiles, 'terrainTiles', ({key, collider, cells, size, origin, apron}) => keyed(key) && finite(collider) && whole(cells, 1) && finite(size) && size > 0 && Array.isArray(origin) && origin.length > 0 && origin.every(finite) && (apron === undefined || whole(apron)));
  if (saved.origin !== undefined && !point(saved.origin)) refuse('origin');
  // One of an earlier build may have none: what it holds was looked at, and that is all.
  if (saved.seal === undefined ? saved.producer === CHECKPOINT_PRODUCER : saved.seal !== sealOf(saved.bytes, rowsOf(saved))) throw new TypeError('Damaged physics checkpoint: it is not what was written');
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
  const saved = {
    format: CHECKPOINT_FORMAT, producer: CHECKPOINT_PRODUCER, stateCodec: CHECKPOINT_STATE_CODEC, bytes: physics.world.takeSnapshot(),
    tick: physics.tickCount, floor: physics.floorCollider.handle, pets, props, constraints, terrainTiles,
    ...(physics.origin.some(Boolean) ? {origin: [...physics.origin]} : {})
  };
  return {...saved, seal: sealOf(saved.bytes, rowsOf(saved))};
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
