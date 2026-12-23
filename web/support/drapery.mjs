// A cloth that falls on a table, a curtain through which a ball is thrown and
// whose shreds go on as rigid bodies, and a weight that swings on a rope: one
// story, told the same in Node and in every browser.
import {clothLattice, ropeLattice} from '../src/spring-lattice.js';

export const STEPS = 8, THICKNESS = {cloth: .01, curtain: .01, rope: .02};
const dt = 1 / 60 / STEPS, gravity = [0, -9.81, 0];
const box = (...halfExtents) => ({kind: 'box', halfExtents}), ball = radius => ({kind: 'sphere', radius}), primitive = ({kind, halfExtents, radius}) => kind === 'box' ? {kind, width: 2 * halfExtents[0], height: 2 * halfExtents[1], depth: 2 * halfExtents[2]} : {kind, radius};
// What stands there, what is thrown, and what a shred is a copy of.
export const BODIES = [
  {id: 'table', mode: 'fixed', shape: box(.42, .35, .3), position: [-1.4, .35, 0]},
  {id: 'bowl', mode: 'fixed', shape: ball(.16), position: [-1.4, .76, 0]},
  {id: 'wall', mode: 'fixed', shape: box(1.5, .9, .1), position: [1.3, .9, -3]},
  {id: 'ball', mode: 'dynamic', shape: ball(.14), density: 40, position: [1.3, 1.2, 3], velocity: [0, 2.2, -9]},
  {id: 'weight', mode: 'dynamic', shape: ball(.09), density: 900, position: [.9, 1.55, 0]},
  {id: 'shred', mode: 'dynamic', activation: 'host', shape: box(.1, .1, .1), position: [40, 1, 0]},
];
export const draperyDocument = () => ({format: 'this.world/1',
  scene: {version: '2', nodes: BODIES.map(({id, position, shape}) => ({id, position, primitive: primitive(shape)}))},
  simulation: {bodies: BODIES.map(({position, ...body}) => body)}});

/** `fine` is how many times finer the two cloths are woven. */
export function draperyLattices(fine = 1) {
  const count = n => fine * (n - 1) + 1, spacing = .06 / fine, side = count(25), wide = count(21);
  return [
    {id: 'cloth', radius: .7 * spacing, friction: .4,
      spec: clothLattice({dt, gravity, columns: side, rows: side, spacing, young: 3e4, thickness: .0012, density: 380, origin: [-1.4 - .72, 1.15, -.72], damping: .01, air: {density: 1.2, friction: .02}})},
    {id: 'curtain', radius: .7 * spacing, friction: .3,
      spec: clothLattice({dt, gravity, columns: wide, rows: wide, spacing, young: 3e4, thickness: .0012, density: 380, origin: [1.3 - .6, 1.9, .3], along: [0, -1, 0], damping: .01, breakStrain: .12, toughness: .002, air: {density: 1.2, friction: .02},
        pinned: Array.from({length: wide}, (_, i) => [i, wide * (wide - 1) + i]).flat()})},
    {id: 'rope', radius: .01, friction: .3, attach: [{node: 12, body: 'weight', point: [0, .09, 0]}],
      spec: ropeLattice({dt, gravity, segments: 12, spacing: .06, mass: .02, stiffness: 2400, damping: 1, from: [.18, 1.64, 0], direction: [1, 0, 0], pinned: [0]})},
  ];
}

/** The ticks of the story: what `each` is told is all there is to draw it. */
export async function drapery({createWorld, createLatticeWorld, ticks = 300, fine = 1, each = () => {}}) {
  const world = await createWorld(draperyDocument(), {journalLimit: 0}), lattices = draperyLattices(fine), host = createLatticeWorld(world, {steps: STEPS, lattices});
  let spawns = [], retire = [], shreds = 0, broken = 0;
  try {
    for (let tick = 0; tick < ticks; tick++) {
      const wind = [0, 0, .8 * Math.fround(Math.abs((tick % 120) / 60 - 1))], started = performance.now();
      const {lattices: told} = host.step([], {spawns: spawns.map(({spawn}) => spawn)}, {cloth: {}, curtain: {wind, ...(retire.length ? {retire} : {})}});
      const spent = performance.now() - started, born = spawns;
      broken += told.curtain.broken.length;
      spawns = [];retire = [];
      // A shred goes on as a body: a piece that hangs by nothing any more, too small to bend much, and more than a thread.
      if (told.curtain.broken.length) {
        const pieces = host.lattice('curtain').components(), sizes = new Map();
        for (const piece of pieces) if (piece >= 0) sizes.set(piece, (sizes.get(piece) ?? 0) + 1);
        const pinned = new Set(lattices[1].spec.nodes.flatMap((node, i) => node.pinned ? [pieces[i]] : []));
        for (const [piece, size] of sizes) if (size >= 6 && size <= 60 * fine ** 2 && !pinned.has(piece)) {
          const {spawn, ...part} = host.piece('curtain', piece);
          spawns.push({part, spawn: {body: 'shred-' + ++shreds, like: 'shred', ...spawn}});retire.push(...part.nodes);
        }
      }
      if (await each({tick, world, host, lattices, born, spent}) === false) break;
    }
    return {broken, shreds};
  } finally { host.dispose();world.dispose(); }
}
/** All that moves, as plain numbers: what one tells of it the others must tell too. */
export const placesOf = ({world, host}, shreds) => [...['cloth', 'curtain', 'rope'].flatMap(id => Array.from(host.peek(id).positions)),
  ...['ball', 'weight', ...shreds].flatMap(id => {const {position, rotation} = world.pose(id);return [...position, ...rotation];})];
