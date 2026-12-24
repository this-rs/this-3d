// A tube of two bones whose skin is known everywhere: how much of a point goes with the second bone, and how far a shape takes
// it, are formulas of its place. Whatever its surface is made of, where each of its points has to be is told without it.
export const RADIUS = .1, HALF = .4, BLEND = .15, SWELL = .4;
/** From nought under the elbow to one over it, as smooth at its ends as between them. */
export const weight = y => { const t = Math.min(1, Math.max(0, (y + BLEND) / (2 * BLEND))); return t * t * t * (10 - t * (15 - 6 * t)); };
/** The most that it bends anywhere: what the error of a coarser one goes by. */
export const WEIGHT_CURVE = 10 / Math.sqrt(3) / (2 * BLEND) ** 2;
/** How far the shape takes a point when it weighs one. */
export const swell = ([x, y, z]) => { const by = SWELL * Math.exp(-40 * y * y); return [x * by, 0, z * by]; };

/** The tube in rows, in two materials that meet at the elbow, with a seam of its texture along one side. */
export function tubeOf(rows, sides = 16, {weigh = weight} = {}) {
  const positions = [], faces = [], at = (r, s) => r * sides + s % sides;
  for (let r = 0; r <= rows; r++) for (let s = 0; s < sides; s++) { const a = 2 * Math.PI * s / sides; positions.push([RADIUS * Math.sin(a), -HALF + 2 * HALF * r / rows, RADIUS * Math.cos(a)]); }
  for (let r = 0; r < rows; r++) for (let s = 0; s < sides; s++) {
    const [u, v, material] = [[s / sides, (s + 1) / sides], [r / rows, (r + 1) / rows], r < rows / 2 ? 0 : 1];
    faces.push({vertices: [at(r, s), at(r, s + 1), at(r + 1, s + 1)], uv: [[u[0], v[0]], [u[1], v[0]], [u[1], v[1]]], material}, {vertices: [at(r, s), at(r + 1, s + 1), at(r + 1, s)], uv: [[u[0], v[0]], [u[1], v[1]], [u[0], v[1]]], material});
  }
  return {positions, faces, groups: {base: positions.map(([, y]) => 1 - weigh(y)), tip: positions.map(([, y]) => weigh(y))}, shapes: {swell: positions.map(swell)}};
}

/** Its two bones, one at the foot and one at the elbow, and a second where it bends one way and the other, swollen at each end. */
export const RIG = {bones: [{name: 'base', rest: {position: [0, -HALF, 0], rotation: [0, 0, 0, 1]}}, {name: 'tip', parent: 'base', rest: {position: [0, HALF, 0], rotation: [0, 0, 0, 1]}}]};
export const MOST = 70 * Math.PI / 180;
const turn = angle => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
/** What the clip does at a tick, which has a key at each. */
export const bendAt = tick => ({angle: MOST * Math.sin(2 * Math.PI * tick / 60), swollen: .5 - .5 * Math.cos(4 * Math.PI * tick / 60)});
export const CLIPS = {bend: {length: 60, loop: true, keys: Array.from({length: 61}, (_, tick) => { const {angle, swollen} = bendAt(tick); return {tick, pose: {tip: {rotation: turn(angle)}}, morphs: {swell: Math.min(1, swollen)}}; })}};

/** Where a point of the tube goes: swollen, then taken by each bone for what it weighs. */
export function moved([x, y, z], {angle, swollen}) {
  const [a, , c] = swell([x, y, z]), p = [x + swollen * a, y, z + swollen * c], w = weight(y), [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [(1 - w) * p[0] + w * (cos * p[0] - sin * p[1]), (1 - w) * p[1] + w * (sin * p[0] + cos * p[1]), p[2]];
}
