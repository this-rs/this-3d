// A box of sand, two metres by three: a spout that pours a heap, a wheel that is drawn across, a ball and a crate that fall on it.
// The same in Node and in a page, to the last bit; nothing here draws.
import {createSoftGround} from '@this-rs/3d/soft-ground';
import {createWorld} from '@this-rs/3d/world';

export const SIZE = [3, 2], DEPTH = .3, TICKS = 360, FORMAT = 'this.example.sandbox/1';
export const SAND = cells => ({nx: 3 * cells / 2, nz: cells, dx: SIZE[1] / cells, depth: DEPTH, friction: .62, density: 1600, bearing: 40, grip: .5, packing: .4, steps: 4});
const lying = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
export const BODIES = [
  {id: 'ball', at: [2.35, 1.6, .55], shape: {kind: 'sphere', radius: .16}, density: 2400},
  {id: 'crate', at: [2.3, .9, 1.45], turned: [.06, .1, .03, Math.sqrt(1 - .0036 - .01 - .0009)], shape: {kind: 'box', halfExtents: [.17, .17, .17]}, density: 700},
  {id: 'wheel', at: [.45, DEPTH + .235, 1.5], turned: lying, shape: {kind: 'cylinder', radius: .24, halfHeight: .07}, density: 900, velocity: [.7, 0, 0]},
];
const seen = shape => shape.kind === 'box' ? {kind: 'box', width: 2 * shape.halfExtents[0], height: 2 * shape.halfExtents[1], depth: 2 * shape.halfExtents[2]} : shape.kind === 'sphere' ? {kind: 'sphere', radius: shape.radius} : {kind: 'cylinder', radius: shape.radius, height: 2 * shape.halfHeight};
export const document = () => ({format: 'this.world/1', scene: {version: '2', nodes: BODIES.map(({id, at, turned, shape}) => ({id, position: at, ...(turned ? {quaternion: turned} : {}), primitive: seen(shape)}))},
  simulation: {bodies: BODIES.map(({at, turned, ...body}) => ({mode: 'dynamic', canSleep: false, ...body}))}});

/** The numbers of a state in eight letters. */
function letters(lists) {
  let a = 2166136261; const bytes = new Uint8Array(8), view = new DataView(bytes.buffer);
  for (const list of lists) for (const value of list) { view.setFloat64(0, value); for (const byte of bytes) a = Math.imul(a ^ byte, 16777619); }
  return (a >>> 0).toString(16).padStart(8, '0');
}
export async function openSandbox({cells = 64} = {}) {
  const sand = SAND(cells), world = await createWorld(document(), {journalLimit: 0}), ground = createSoftGround(world, sand), {nx, nz} = sand, spout = [nx / 6 | 0, nz / 4 | 0], under = [0, 1, nx, nx + 1].map(more => spout[1] * nx + spout[0] + more), whole = ground.volume();
  let poured = 0;
  return {
    world, ground, sand,
    step() {
      const {tick} = world, exchange = tick < 240 ? under.map(cell => ({cell, volume: 2.5e-5})) : undefined, v = world.rigidBodyKinematics('wheel').linearVelocity[0];
      if (exchange) poured += 1e-4;
      // The wheel is drawn by its axle, at a steady pace, as far as the crate.
      return ground.step([], tick < 170 ? {wrenches: [{body: 'wheel', atTick: tick, force: [Math.max(0, Math.min(400, 600 * (.7 - v) + 60)), 0, 0]}]} : {}, exchange ? {exchange} : {});
    },
    /** Nothing is lost: what was there and what was poured, less what is there and what was packed. */
    missing: () => whole + poured - ground.volume() - ground.packed(),
    digest() { const {depth, pressed} = ground.state(); return letters([depth, pressed, ...BODIES.flatMap(({id}) => { const {position, rotation} = world.pose(id); return [position, rotation]; })]); },
    close() { ground.dispose(); world.dispose(); },
  };
}
