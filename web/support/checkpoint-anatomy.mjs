// What a world checkpoint is made of, found by difference: crowds that differ
// by one thing are weighed, and what they hold is counted by handing the
// binary state to a bare Rapier. No knowledge of the binary format.
import RAPIER from '@dimforge/rapier3d-compat';
import {createWorld} from '@this-rs/3d/world';
import {checkpointBytes} from './checkpoint-size.mjs';

const SOLIDS = {
  box: [{kind: 'box', width: .5, height: .5, depth: .5}, {kind: 'box', halfExtents: [.25, .25, .25]}],
  sphere: [{kind: 'sphere', radius: .25}, {kind: 'sphere', radius: .25}],
};
/**
 * `count` bodies, `gap` metres apart. `floor`: an 80 m slab whose top is the
 * ground of the world itself (`flush`), or two metres under it (`under`).
 * `ground: false` replaces the ground of the world by a triangle far away.
 */
export function crowd(count, {solid = 'box', height = .26, gap = 2, gravity, mode = 'dynamic', floor = 'flush', ground = true, host = false} = {}) {
  const [primitive, shape] = SOLIDS[solid];
  return {format: 'this.world/1', scene: {version: '2', nodes: [
    {id: 'floor', position: [0, floor === 'flush' ? -.1 : -2.1, 0], primitive: {kind: 'box', width: 80, height: .2, depth: 80}},
    ...Array.from({length: count}, (_, i) => ({id: 'e' + String(i).padStart(3, '0'), position: [(i % 16 - 8) * gap, height, (Math.floor(i / 16) - 8) * gap], primitive})),
  ]}, simulation: {...(gravity ? {gravity} : {}),
    ...(ground ? {} : {terrain: {vertices: [900, -9, 900, 900, -9, 901, 901, -9, 900], triangles: [0, 1, 2]}}),
    bodies: [
      {id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [40, .1, 40]}},
      ...Array.from({length: count}, (_, i) => ({id: 'e' + String(i).padStart(3, '0'), mode, ...(host ? {activation: 'host'} : {}), shape})),
    ]}};
}
export async function settled(source, ticks = 60) {
  const world = await createWorld(source), hosted = source.simulation.bodies.filter(body => body.activation === 'host').map(body => body.id);
  for (let from = 0; from < hosted.length; from += 32) world.step([], {spawns: hosted.slice(from, from + 32).map(body => ({body, atTick: world.tick}))});
  for (let k = 0; k < ticks; k++) world.step();
  return world;
}
/**
 * What a physics state holds, counted by Rapier alone: bodies, contacts with
 * a triangle mesh (the ground, or a slab wide enough to be one) with the
 * faces and points of each, and contacts between two solids with theirs.
 */
export async function census(bytes) {
  await RAPIER.init();
  const world = RAPIER.World.restoreSnapshot(bytes), colliders = [];
  const out = {bodies: 0, grounded: 0, faces: 0, groundPoints: 0, touching: 0, points: 0};
  try {
    world.forEachRigidBody(() => { out.bodies++; });
    world.forEachCollider(collider => { colliders.push(collider); });
    for (const first of colliders) world.contactPairsWith(first, second => {
      if (second.handle <= first.handle) return;
      const mesh = [first, second].some(collider => collider.shapeType() === RAPIER.ShapeType.TriMesh);
      out[mesh ? 'grounded' : 'touching']++;
      world.contactPair(first, second, manifold => {
        if (mesh) out.faces++;
        out[mesh ? 'groundPoints' : 'points'] += manifold.numContacts();
      });
    });
  } finally { world.free(); }
  return out;
}
/** What one more body adds to a crowd: bytes of the state and of the JSON, and what the state holds. */
export async function perBody(options, {ticks = 60, from = 64, to = 192} = {}) {
  const rows = [];
  for (const count of [from, to]) {
    const world = await settled(crowd(count, options), ticks);
    try {
      const checkpoint = world.checkpoint(), {binary, json} = checkpointBytes(checkpoint);
      rows.push({binary, json, document: new TextEncoder().encode(JSON.stringify(checkpoint.source)).length, ...await census(checkpoint.physics.bytes)});
    } finally { world.dispose(); }
  }
  return Object.fromEntries(Object.keys(rows[0]).map(key => [key, (rows[1][key] - rows[0][key]) / (to - from)]));
}
const THINGS = ['bodies', 'grounded', 'faces', 'groundPoints', 'touching', 'points'], AIR = {height: 20, gravity: [0, 0, 0]};
/**
 * The bytes of each thing, from six crowds that hold them in different
 * proportions: as many unknowns, solved by elimination.
 */
export async function prices() {
  const crowds = [AIR, {ground: false}, {solid: 'sphere', ground: false}, {solid: 'sphere', floor: 'under'}, {...AIR, gap: .505}, {...AIR, solid: 'sphere', gap: .505}];
  const rows = [];
  for (const options of crowds) { const row = await perBody(options); rows.push([...THINGS.map(thing => row[thing]), row.binary]); }
  const n = THINGS.length;
  for (let k = 0; k < n; k++) {
    let best = k;
    for (let i = k; i < n; i++) if (Math.abs(rows[i][k]) > Math.abs(rows[best][k])) best = i;
    [rows[k], rows[best]] = [rows[best], rows[k]];
    if (Math.abs(rows[k][k]) < 1e-6) throw new Error('these crowds do not tell ' + THINGS[k] + ' from the rest');
    for (let i = 0; i < n; i++) if (i !== k) { const f = rows[i][k] / rows[k][k]; for (let j = k; j <= n; j++) rows[i][j] -= f * rows[k][j]; }
  }
  return Object.fromEntries(THINGS.map((thing, k) => [thing, rows[k][n] / rows[k][k]]));
}
export const priceOf = (bytes, row) => THINGS.reduce((sum, thing) => sum + bytes[thing] * row[thing], 0);
