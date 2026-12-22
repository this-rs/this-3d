// The scenes of the rigid mechanics witnesses, as World documents: the same
// ones for the World and for the native runner. Everything stands well above
// the world's own ground plane at y = 0.
const box = (width, height, depth) => ({kind: 'box', width, height, depth});
const world = (nodes, bodies, gravity) => ({format: 'this.world/1', scene: {version: '2', nodes}, simulation: {...(gravity ? {gravity} : {}), bodies}});
export const G = 9.81, DT = 1 / 60;
// The backend integrates each tick in four sub-steps, velocity first. Under a
// constant acceleration a, after n ticks, it has moved a·h²·N(N+1)/2 with
// h = dt/4 and N = 4n: the continuous a·t²/2 plus a·t·dt/8.
export const SUBSTEPS = 4;
export const stepped = (a, ticks, dt = DT) => a * (dt / SUBSTEPS) ** 2 * (SUBSTEPS * ticks) * (SUBSTEPS * ticks + 1) / 2;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Axes of a ramp that goes down towards +x at `degrees`: along it, away from it, and a place on it. */
export function incline(degrees, lift = 4) {
  const angle = degrees * Math.PI / 180, along = [Math.cos(angle), -Math.sin(angle), 0], up = [Math.sin(angle), Math.cos(angle), 0];
  return {angle, along, up, lift, place: (metres, above) => [along[0] * metres + up[0] * above, lift + along[1] * metres + up[1] * above, 0],
    turn: [0, 0, Math.sin(-angle / 2), Math.cos(-angle / 2)]};
}
/** A block on a ramp; both carry the friction `mu`, so the pair has `mu`. */
export function slope(mu, {degrees = 20, half = [.15, .15, .15], density = 500, length = 5, from = -3, lift = 4} = {}) {
  const {place} = incline(degrees, lift);
  return world([
    {id: 'ramp', position: place(0, -.1), rotation: [0, 0, -degrees], primitive: box(2 * length, .2, 2)},
    {id: 'block', position: place(from, half[1]), rotation: [0, 0, -degrees], primitive: box(...half.map(h => 2 * h))}],
  [{id: 'ramp', mode: 'fixed', shape: {kind: 'box', halfExtents: [length, .1, 1]}, friction: mu},
    {id: 'block', mode: 'dynamic', shape: {kind: 'box', halfExtents: half}, density, friction: mu}]);
}
/** A ball on a ramp, at rest. */
export function rolling(mu, {degrees = 20, radius = .15, density = 500, length = 5, from = -4, lift = 4} = {}) {
  const {place} = incline(degrees, lift);
  return world([
    {id: 'ramp', position: place(0, -.1), rotation: [0, 0, -degrees], primitive: box(2 * length, .2, 2)},
    {id: 'ball', position: place(from, radius), primitive: {kind: 'sphere', radius}}],
  [{id: 'ramp', mode: 'fixed', shape: {kind: 'box', halfExtents: [length, .1, 1]}, friction: mu},
    {id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius}, density, friction: mu}]);
}
/** Cubes one upon the other on a fixed slab whose top is at 2 m. */
export function stack(cubes = 6, {half = .25, density = 400, gravity} = {}) {
  const nodes = [{id: 'slab', position: [0, 1.5, 0], primitive: box(6, 1, 6)}];
  const bodies = [{id: 'slab', mode: 'fixed', shape: {kind: 'box', halfExtents: [3, .5, 3]}}];
  for (let i = 0; i < cubes; i++) {
    nodes.push({id: 'cube' + i, position: [0, 2 + half + 2 * half * i, 0], primitive: box(2 * half, 2 * half, 2 * half)});
    bodies.push({id: 'cube' + i, mode: 'dynamic', shape: {kind: 'box', halfExtents: [half, half, half]}, density});
  }
  return world(nodes, bodies, gravity === undefined ? undefined : [0, -gravity, 0]);
}
/** A ball shot at a wall two centimetres thick, in zero gravity. `through` puts the wall in a group the ball ignores. */
export const WALL = 3, THICK = .01;
export function shot(speed, restitution, radius, through = false) {
  return world([
    {id: 'wall', position: [WALL, 5, 0], primitive: box(2 * THICK, 2, 2)},
    {id: 'ball', position: [2, 5, 0], primitive: {kind: 'sphere', radius}}],
  [{id: 'wall', mode: 'fixed', shape: {kind: 'box', halfExtents: [THICK, 1, 1]}, restitution, ...(through ? {collisionGroups: [2, 2]} : {})},
    {id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius}, density: 2000, velocity: [speed, 0, 0], restitution,
      ...(through ? {collisionGroups: [1, 1]} : {})}], [0, 0, 0]);
}
/** One free ball under a vertical gravity, 0 for none. */
export const free = gravity => world([{id: 'probe', position: [0, 50, 0], primitive: {kind: 'sphere', radius: .2}}],
  [{id: 'probe', mode: 'dynamic', shape: {kind: 'sphere', radius: .2}, density: 1000}], [0, gravity, 0]);
/** A ball thrown at a fixed plate at `degrees` from its normal, in zero gravity. */
export function bounce({speed = 5, degrees = 45, restitution = .5, mu = 0, radius = .1, away = .37} = {}) {
  const angle = degrees * Math.PI / 180, normal = speed * Math.cos(angle), tangent = speed * Math.sin(angle);
  return world([
    {id: 'plate', position: [0, 19.5, 0], primitive: box(60, 1, 6)},
    {id: 'ball', position: [-away * tangent / normal, 20 + radius + away, 0], primitive: {kind: 'sphere', radius}}],
  [{id: 'plate', mode: 'fixed', shape: {kind: 'box', halfExtents: [3, .5, 3]}, friction: mu, restitution},
    {id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius}, density: 1000, velocity: [tangent, -normal, 0], friction: mu, restitution}], [0, 0, 0]);
}
/** Two balls that meet, `aside` metres off centre, in zero gravity, without friction. They never sleep: a slow one would stop dead. */
export function meeting({ratio = 1, restitution = .5, aside = 0, speeds = [3, -2], radius = .1, apart = 1} = {}) {
  const volume = 4 / 3 * Math.PI * radius ** 3;
  return world(['a', 'b'].map((id, k) => ({id, position: [(k - .5) * apart, 20 + k * aside, 0], primitive: {kind: 'sphere', radius}})),
    ['a', 'b'].map((id, k) => ({id, mode: 'dynamic', shape: {kind: 'sphere', radius}, density: (k ? ratio : 1) * 4 / volume, velocity: [speeds[k], 0, 0], friction: 0, restitution, canSleep: false})), [0, 0, 0]);
}
