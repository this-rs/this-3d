// The measurements behind docs/world-contacts.md: how far the backend's own
// distance is from the distance, and what is left of each body's momentum when
// the contacts it was told are taken away. Run from web/:
//
//   node scripts/measure-contacts.mjs [places] [seconds]
import RAPIER from '@dimforge/rapier3d-compat';
import {createWorld} from '@this-rs/3d/world';
import {placedShape, placedTriangle, shapeDistance} from '../src/convex-distance.js';
import {machine} from '../support/machine.mjs';
import {placedAt, randomOf, randomShape} from '../test/support/convex-certificate.mjs';

const places = Number(process.argv[2] ?? 4000), seconds = Number(process.argv[3] ?? 10);
const random = randomOf(325);

// 1. The same places put to the backend and to the engine's own distance, which test/convex-distance.test.mjs proves.
{
  await RAPIER.init();
  const {ColliderDesc: Make} = RAPIER, vector = ([x, y, z]) => ({x, y, z}), world = new RAPIER.World(vector([0, 0, 0]));
  const kinds = ['sphere', 'capsule', 'box', 'cylinder', 'convexHull', 'triangle'], rows = {};
  const made = {sphere: ({radius}) => Make.ball(radius), box: ({halfExtents}) => Make.cuboid(...halfExtents), capsule: ({halfHeight, radius}) => Make.capsule(halfHeight, radius), cylinder: ({halfHeight, radius}) => Make.cylinder(halfHeight, radius),
    convexHull: ({points}) => Make.convexHull(new Float32Array(points.flat())), triangle: ({points}) => Make.triangle(...points.map(vector))};
  const collider = ({shape, position, rotation: [x, y, z, w]}) => { const desc = made[shape.kind](shape); return desc && world.createCollider(desc.setTranslation(...position).setRotation({x, y, z, w})); };
  const kept = [];
  for (const [i, first] of kinds.entries()) for (const second of kinds.slice(i)) {
    if (first === 'triangle') continue;
    const off = [];
    let missed = 0;
    for (let run = 0; run < places; run++) {
      const a = randomShape(random, first), b = randomShape(random, second), placed = shape => placedAt(shape, placedShape, placedTriangle);
      // Slid along the line that joins them until they are as far apart as wanted: under two centimetres.
      const from = shapeDistance(placed(a), placed(b)), gap = random() * .02;
      if (!from) continue;
      b.position = b.position.map((v, k) => v - from.normal[k] * (from.distance - gap));
      const [here, there] = [placed(a), placed(b)], found = shapeDistance(here, there);
      if (run < 100) kept.push([here, there]);
      const [one, other] = [collider(a), collider(b)];
      if (one && other) { const told = one.contactCollider(other, .05); if (told) off.push(Math.abs(told.distance - found.distance)); else missed++; }
      for (const each of [one, other]) if (each) world.removeCollider(each, false);
    }
    const share = limit => (100 * off.filter(value => value > limit).length / off.length).toFixed(1) + ' %';
    rows[first + ', ' + second] = {places: off.length, '> 0.1 mm': share(1e-4), '> 1 mm': share(1e-3), 'worst, mm': +(Math.max(...off) * 1e3).toFixed(2), 'not found within 5 cm': missed};
  }
  world.free();
  console.log('# Distance told by the backend, against the distance'); console.table(rows);
  const rounds = Array.from({length: 40}, () => { const start = performance.now(); for (const [a, b] of kept) shapeDistance(a, b); return (performance.now() - start) / kept.length * 1000; }).sort((a, b) => a - b);
  console.log(`${rounds[20].toFixed(1)} µs for one distance of the engine, over ${kept.length} pairs of every kind`);
}

// 2. Newton's second law, body by body: m Δv − m g dt − Σ impulses. Friction is not told, so either there is none, or only
// the vertical is looked at. The implicit ground has a friction of its own: the bins without any stand five metres above it.
const DT = 1 / 60, G = 9.81, half = (x, y, z) => ({kind: 'box', halfExtents: [x, y, z]});
const shapes = [{kind: 'sphere', radius: .25}, half(.25, .2, .15), {kind: 'capsule', radius: .15, halfHeight: .2}, {kind: 'cylinder', radius: .2, halfHeight: .15}];
async function account({name, count, friction, axes, floor}) {
  const bodies = [], nodes = [], add = (id, position, body) => { nodes.push({id, position, primitive: {kind: 'sphere', radius: .1}}); bodies.push({id, friction, restitution: .2, ...body}); };
  const up = floor === 'ground' ? 0 : 5;
  // A fixed box wider than three metres is a mesh for the backend; a smaller one is a convex shape.
  if (floor === 'tiles') for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) add(`tile${x}${z}`, [x * 2.9, up - .25, z * 2.9], {mode: 'fixed', shape: half(1.45, .25, 1.45)});
  if (floor === 'slab') add('slab', [0, up - .25, 0], {mode: 'fixed', shape: half(4.35, .25, 4.35)});
  if (floor !== 'ground') for (const [id, x, z, w, d] of [['west', -2.6, 0, .1, 2.7], ['east', 2.6, 0, .1, 2.7], ['north', 0, -2.6, 2.7, .1], ['south', 0, 2.6, 2.7, .1]]) add(id, [x, up + 1.4, z], {mode: 'fixed', shape: half(w, 1.45, d)});
  for (let i = 0; i < count; i++) add('b' + String(i).padStart(3, '0'), floor === 'ground' ? [(i % 9 - 4) * 1.4, 1 + i % 4 / 4, (Math.floor(i / 9) - 4) * 1.4] : [(i % 6 - 2.5) * .75, up + 1 + Math.floor(i / 36) * .8, (Math.floor(i / 6) % 6 - 2.5) * .75], {mode: 'dynamic', canSleep: false, density: 1 + i % 3, shape: shapes[i % shapes.length]});
  const world = await createWorld({format: 'this.world/1', scene: {version: '2', nodes}, simulation: {bodies}}, {contacts: true, journalLimit: 0});
  const live = bodies.filter(body => body.mode === 'dynamic').map(({id}) => id), told = {'body-ticks': 0, rows: 0, 'rows in doubt': 0, 'worst, N·s': 0, 'in doubt': 0, 'off by > 1 mN·s': 0, 'worst of those, N·s': 0};
  for (let tick = 0; tick < seconds * 60; tick++) {
    const before = new Map(live.filter(id => world.pose(id)).map(id => [id, world.rigidBodyKinematics(id)]));
    world.step();
    const got = new Map([...before.keys()].map(id => [id, [0, 0, 0]])), unsure = new Set(), leaning = new Set();
    for (const {a, b, impulse, exact} of world.contacts({maxContacts: 4096}).contacts) {
      told.rows++; told['rows in doubt'] += !exact;
      for (const [who, sign] of [[a, -1], [b, 1]]) { if (!exact) unsure.add(who.id); if (b.kind !== 'terrain') leaning.add(who.id); if (got.has(who.id)) impulse.forEach((value, k) => { got.get(who.id)[k] += sign * value; }); }
    }
    for (const [id, {mass, linearVelocity: from}] of before) {
      // On the flat ground alone friction is level: the vertical is then all told. Between two bodies it is not.
      if (!world.pose(id) || floor === 'ground' && leaning.has(id)) continue;
      const to = world.rigidBodyKinematics(id).linearVelocity, missing = Math.hypot(...axes.map(k => mass * (to[k] - from[k]) + (k === 1 ? mass * G * DT : 0) - got.get(id)[k]));
      told['body-ticks']++;
      if (unsure.has(id)) { told['in doubt']++; if (missing > 1e-3) { told['off by > 1 mN·s']++; told['worst of those, N·s'] = Math.max(told['worst of those, N·s'], missing); } }
      else told['worst, N·s'] = Math.max(told['worst, N·s'], missing);
    }
  }
  world.dispose();
  return [name, told];
}
const rows = Object.fromEntries([
  await account({name: 'heap on convex tiles, no friction', count: 72, friction: 0, axes: [0, 1, 2], floor: 'tiles'}),
  await account({name: 'heap on a wide slab, a mesh, no friction', count: 72, friction: 0, axes: [0, 1, 2], floor: 'slab'}),
  await account({name: 'what lies on the ground alone, friction 0.6, vertical only', count: 72, friction: .6, axes: [1], floor: 'ground'})]);
console.log('# What is left of the momentum of a body once its contacts and its weight are taken away'); console.table(rows);
console.log(JSON.stringify(machine()));
