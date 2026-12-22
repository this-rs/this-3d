// Maps for the navigation witnesses: a world document, and for the flat ones
// the same map as convex obstacles, for the exact reference.
/** A stream of numbers in [0, 1) that a seed repeats. */
export const seeded = seed => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** One solid: its node and its body. `turn` is a heading in radians. */
export function solid(id, shape, position, {turn = 0, quaternion = [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)], ...body} = {}) {
  const primitive = shape.kind === 'box' ? {kind: 'box', width: 2 * shape.halfExtents[0], height: 2 * shape.halfExtents[1], depth: 2 * shape.halfExtents[2]}
    : shape.kind === 'cylinder' ? {kind: 'cylinder', radius: shape.radius, height: 2 * shape.halfHeight}
      : shape.kind === 'capsule' ? {kind: 'capsule', radius: shape.radius, halfHeight: shape.halfHeight} : {kind: 'sphere', radius: shape.radius ?? .1};
  return {node: {id, position, quaternion, primitive}, body: {id, mode: 'fixed', shape, ...body}};
}
export const block = (id, min, max, body) => solid(id, {kind: 'box', halfExtents: min.map((v, k) => (max[k] - v) / 2)}, min.map((v, k) => (v + max[k]) / 2), body);
export const mapDocument = (solids, simulation = {}, nodes = []) => ({format: 'this.world/1', scene: {version: '2', nodes: [...solids.map(part => part.node), ...nodes]},
  simulation: {...simulation, bodies: solids.map(part => part.body)}});

/**
 * A square floor of `size` metres with walls of any heading standing on it,
 * and a pit in half of the maps. `obstacles` is what the exact reference
 * reads: a wall keeps the centre of the agent `radius` away, a pit only out.
 */
export function flatMap(random, {size = 8, radius = .25, walls = 3 + Math.floor(random() * 6)} = {}) {
  const between = (a, b) => a + (b - a) * random(), solids = [], obstacles = [];
  if (random() < .5) {
    const [x, z, w, d] = [between(1, size - 3), between(1, size - 3), between(.4, 2), between(.4, 2)];
    solids.push(block('west', [0, -1, 0], [x, 0, size]), block('east', [x + w, -1, 0], [size, 0, size]),
      block('south', [x, -1, 0], [x + w, 0, z]), block('north', [x, -1, z + d], [x + w, 0, size]));
    obstacles.push({keep: 0, ring: [[x, z], [x + w, z], [x + w, z + d], [x, z + d]]});
  } else solids.push(block('floor', [0, -1, 0], [size, 0, size]));
  for (let k = 0; k < walls; k++) {
    const half = [between(.05, 1.6), between(.4, 1), between(.05, .5)], at = [between(0, size), between(0, size)], turn = between(0, Math.PI);
    solids.push(solid('wall-' + k, {kind: 'box', halfExtents: half}, [at[0], half[1], at[1]], {turn}));
    // A heading of `turn` about Y takes x towards −z.
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    obstacles.push({keep: radius, ring: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [at[0] + c * u * half[0] + s * v * half[2], at[1] - s * u * half[0] + c * v * half[2]])});
  }
  return {document: mapDocument(solids), obstacles, bounds: [0, 0, size, size]};
}

/**
 * Ground on several levels: tiles of different heights, some missing, ramps
 * between them, beams overhead, and round or slanted things standing about.
 */
export function levelMap(random, {side = 4, tile = 2} = {}) {
  const between = (a, b) => a + (b - a) * random(), pick = list => list[Math.floor(random() * list.length)], solids = [], tiles = [];
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) {
    const height = pick([0, 0, 0, .15, .15, .3, .8, undefined]), x = i * tile, z = j * tile;
    tiles.push({x, z, height});
    if (height === undefined) continue;
    solids.push(block(`tile-${i}-${j}`, [x, -1, z], [x + tile, height, z + tile]));
    const roll = random(), at = [x + between(.3, tile - .3), z + between(.3, tile - .3)];
    if (roll < .15) solids.push(solid(`post-${i}-${j}`, {kind: 'cylinder', radius: between(.05, .3), halfHeight: .6}, [at[0], height + .6, at[1]]));
    else if (roll < .25) solids.push(solid(`ball-${i}-${j}`, {kind: 'sphere', radius: between(.2, .5)}, [at[0], height + between(0, .3), at[1]]));
    else if (roll < .35) solids.push(solid(`log-${i}-${j}`, {kind: 'capsule', radius: .15, halfHeight: between(.2, .6)}, [at[0], height + .15, at[1]],
      {quaternion: (([a, h]) => [Math.SQRT1_2 * Math.cos(a), 0, Math.SQRT1_2 * Math.sin(a), h])([between(0, 3), Math.SQRT1_2])}));
    else if (roll < .5) solids.push(solid(`beam-${i}-${j}`, {kind: 'box', halfExtents: [between(.3, 1), .1, between(.1, .4)]}, [at[0], height + pick([.6, 1.4]), at[1]], {turn: between(0, 3)}));
    else if (roll < .65) {
      // A wedge: a ramp of 0.8 m that climbs `rise`, as a convex hull.
      const rise = between(.1, .5), w = between(.3, .7);
      solids.push(solid(`wedge-${i}-${j}`, {kind: 'convexHull', points: [[-.8, 0, -w], [.8, 0, -w], [.8, rise, -w], [-.8, 0, w], [.8, 0, w], [.8, rise, w]]}, [x + tile / 2, height, z + tile / 2], {turn: pick([0, Math.PI / 2, Math.PI, -Math.PI / 2])}));
    }
  }
  return {document: mapDocument(solids), tiles, size: side * tile};
}
