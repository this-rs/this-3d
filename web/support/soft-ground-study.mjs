// Bodies on grains in a few cases that somebody else has worked out, or measured: the tables of docs/granular.md.
//   node support/soft-ground-study.mjs [drop|wheel|speed]
import {createSoftGround} from '@this-rs/3d/soft-ground';
import {createWorld} from '@this-rs/3d/world';

export const g = 9.81;
const seen = shape => shape.kind === 'box' ? {kind: 'box', width: 2 * shape.halfExtents[0], height: 2 * shape.halfExtents[1], depth: 2 * shape.halfExtents[2]} : shape.kind === 'sphere' ? {kind: 'sphere', radius: shape.radius} : {kind: shape.kind, radius: shape.radius, height: 2 * shape.halfHeight};
/** A World with these bodies, `{id, at, shape, …}`, on this ground. */
export async function onGround(bodies, ground, {joints, paths, options, checkpoint} = {}) {
  const world = await createWorld({format: 'this.world/1', scene: {version: '2', nodes: bodies.map(({id, at, turned, shape}) => ({id, position: at, ...(turned ? {quaternion: turned} : {}), primitive: seen(shape)}))},
    simulation: {bodies: bodies.map(({at, turned, ...body}) => ({mode: 'dynamic', ...(body.mode && body.mode !== 'dynamic' ? {} : {canSleep: false}), ...body})), ...(joints ? {joints} : {}), ...(paths ? {paths} : {})}}, {journalLimit: 0, ...options});
  return {world, ground: createSoftGround(world, ground, checkpoint ? {checkpoint} : {})};
}
/** How deep a ball goes that is let fall from `height` over loose glass beads of .3 mm, and how deep one goes in the laboratory. */
export async function dropped({across, density, height, grip = .3, steps = 8, cells = 2.5}) {
  // Beads that rest at 24°, 1510 kg/m³ in bulk (Uehara and others 2003). A plate goes into .3 mm beads as loose at 0.24 N/cm³ (Li and others 2013): 17 times their weight.
  const beads = 1510, friction = Math.tan(24 * Math.PI / 180), radius = across / 2, dx = across / cells, n = 30, middle = n * dx / 2, deep = 5 * across, near = Math.min(height, .02);
  const {world, ground} = await onGround([{id: 'ball', at: [middle, deep + radius + near, middle], shape: {kind: 'sphere', radius}, density, velocity: [0, -Math.sqrt(2 * g * (height - near)), 0]}], {nx: n, nz: n, dx, depth: deep, friction, density: beads, bearing: 17, grip, steps});
  let lowest = Infinity; for (let k = 0; k < 90; k++) { ground.step(); lowest = Math.min(lowest, world.pose('ball').position[1]); }
  ground.dispose(); world.dispose();
  let measured = .02; for (let k = 0; k < 60; k++) measured = .14 * Math.cbrt((density / (beads * friction * friction)) ** 1.5 * across * across * (height + measured));
  return {depth: deep + radius - lowest, measured};
}
/** A wheel drawn along at a steady speed: how deep it sinks and how much it holds back, against Bekker's rigid wheel. */
export async function drawn({density, packing = 1, grip = .3, dx = .025, steps = 8, bearing = 40, radius = .3, width = .3, speed = .8}) {
  const sand = 1600, k = bearing * sand * g, mass = density * Math.PI * radius * radius * width, weight = mass * g, sunk = (3 * weight / (2 * width * k * Math.sqrt(2 * radius))) ** (2 / 3), holds = width * k * sunk * sunk / 2;
  const {world, ground} = await onGround([{id: 'wheel', at: [.6, .5 + radius - .8 * sunk, .5], turned: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], shape: {kind: 'cylinder', radius, halfHeight: width / 2}, density, velocity: [speed, 0, 0]}], {nx: Math.round(3.6 / dx), nz: Math.round(1 / dx), dx, depth: .5, friction: .6, bearing, density: sand, steps, grip, packing});
  let force = 0, deep = 0, count = 0;
  for (let t = 0; t < 170; t++) {
    const {linearVelocity: v} = world.rigidBodyKinematics('wheel'), pull = Math.max(-weight, Math.min(weight, 20 * mass * (speed - v[0]) + holds));
    ground.step([], {wrenches: [{body: 'wheel', atTick: world.tick, force: [pull, 0, 0]}]});
    if (t >= 90) { force += pull; deep += .5 + radius - world.pose('wheel').position[1]; count++; }
  }
  const volume = ground.volume() + ground.packed(); ground.dispose(); world.dispose();
  return {sunk: deep / count, expected: sunk, pull: force / count, holds, volume};
}

if (process.argv[1]?.endsWith('soft-ground-study.mjs')) {
  const asked = process.argv[2], mm = value => Math.round(1e4 * value) / 10;
  if (!asked || asked === 'drop') for (const across of [.05, .1, .2]) for (const density of [1140, 2200, 7800]) console.log('drop', across, density, (await Promise.all([.05, .2, .8].map(height => dropped({across, density, height})))).map(({depth, measured}) => `${mm(depth)} / ${mm(measured)}`).join(' · '));
  if (!asked || asked === 'wheel') for (const packing of [1, .5, 0]) for (const density of [250, 500, 1000, 2000]) { const {sunk, expected, pull, holds} = await drawn({density, packing}); console.log('wheel', packing, density, mm(sunk), mm(expected), pull.toFixed(1), holds.toFixed(1)); }
  if (!asked || asked === 'speed') for (const [count, cells, steps] of [[1, 64, 8], [10, 64, 8], [10, 64, 4], [10, 128, 8], [40, 128, 4]]) {
    const dx = 6.4 / cells, bodies = Array.from({length: count}, (_, k) => ({id: 'b' + k, at: [.6 + (k % 8) * .7, .7 + .01 * k, .6 + Math.floor(k / 8) * .9], density: 600, shape: k % 2 ? {kind: 'sphere', radius: .15} : {kind: 'box', halfExtents: [.15, .15, .15]}}));
    for (const moves of [false, true]) {
      const {ground, world} = await onGround(bodies, {nx: cells, nz: cells, dx, depth: .5, friction: .6, steps}), took = [];
      for (let t = 0; t < 180; t++) { const since = performance.now(); ground.step([], moves ? {wrenches: bodies.map(({id}) => ({body: id, atTick: world.tick, force: [60 * Math.sin(t / 20), 0, 60 * Math.cos(t / 20)]}))} : {}); if (t >= 60) took.push(performance.now() - since); }
      took.sort((a, b) => a - b); console.log('speed', JSON.stringify({bodies: count, cells: cells * cells, steps, moves, middle: took[60], most: took[113]})); ground.dispose(); world.dispose();
    }
  }
}
