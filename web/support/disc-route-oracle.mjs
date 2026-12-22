// The exact shortest route of a disc between two points of a plane, among
// convex obstacles. It is made of straight lines tangent to circles around the
// corners and of arcs of those circles, and nothing else; this tries them all.
// Written without the navigation modules, to judge them.
//
// An obstacle is {ring: [[x, z], …] counter-clockwise, keep}: the centre stays
// at `keep` metres or more from it (the radius of the disc for a wall, 0 for a
// hole in the ground).
const TAU = 2 * Math.PI, NEAR = 1e-9;
const wrap = angle => ((angle % TAU) + TAU) % TAU;
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1]];
const toSegment = (p, a, b) => {
  const u = minus(b, a), n = u[0] * u[0] + u[1] * u[1], t = n ? Math.min(1, Math.max(0, ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]) / n)) : 0;
  return Math.hypot(p[0] - a[0] - t * u[0], p[1] - a[1] - t * u[1]);
};
const crossing = (a, b, c, d) => {
  const s = cross(minus(b, a), minus(c, a)), t = cross(minus(b, a), minus(d, a)), u = cross(minus(d, c), minus(a, c)), v = cross(minus(d, c), minus(b, c));
  return s * t < -NEAR && u * v < -NEAR;
};
const inside = (ring, p, slack = 0) => ring.every((a, i) => cross(minus(ring[(i + 1) % ring.length], a), minus(p, a)) / Math.hypot(...minus(ring[(i + 1) % ring.length], a)) > slack);
/** Distance from a segment to an obstacle, negative when it goes through it. */
function away(ring, a, b) {
  const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (inside(ring, a, NEAR) || inside(ring, b, NEAR) || inside(ring, middle, NEAR)) return -1;
  let least = Infinity;
  ring.forEach((c, i) => {
    const d = ring[(i + 1) % ring.length];
    least = crossing(a, b, c, d) ? -1 : Math.min(least, toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b));
  });
  return least;
}

export function discRoute(obstacles, start, goal, bounds) {
  const free = (a, b) => obstacles.every(({ring, keep}) => away(ring, a, b) >= keep - 1e-7);
  const within = p => !bounds || (p[0] >= bounds[0] - NEAR && p[0] <= bounds[2] + NEAR && p[1] >= bounds[1] - NEAR && p[1] <= bounds[3] + NEAR);
  if (!within(start) || !within(goal) || !free(start, start) || !free(goal, goal)) return {status: 'blocked'};
  if (free(start, goal)) return {status: 'found', length: Math.hypot(...minus(goal, start)), turns: 0};
  // Circles: the two ends, then every corner with the directions that see it from outside its obstacle.
  const circles = [{at: start, r: 0}, {at: goal, r: 0}];
  for (const {ring, keep} of obstacles) ring.forEach((at, i) => {
    const before = minus(at, ring[(i + ring.length - 1) % ring.length]), after = minus(ring[(i + 1) % ring.length], at);
    const from = Math.atan2(-before[0], before[1]);
    circles.push({at, r: keep, from, turn: wrap(Math.atan2(-after[0], after[1]) - from)});
  });
  const faces = (circle, angle) => circle.turn === undefined || wrap(angle - circle.from + 1e-7) <= circle.turn + 2e-7;
  // States: a circle, gone round to the left (+1) or to the right (-1), at an angle.
  const states = [], leaving = circles.map(() => []), lines = [];
  const state = (circle, side, angle) => { states.push({circle, side, angle}); return states.length - 1; };
  for (let i = 0; i < circles.length; i++) for (let j = 0; j < circles.length; j++) {
    if (i === j || i === 1 || j === 0) continue;
    const A = circles[i], B = circles[j], d = minus(B.at, A.at), length = Math.hypot(...d), heading = Math.atan2(d[1], d[0]);
    for (const s of A.r ? [1, -1] : [1]) for (const t of B.r ? [1, -1] : [1]) {
      // Turning left keeps the circle on the left: its centre is at +r from the line.
      const lean = (s * A.r - t * B.r) / length;
      if (Math.abs(lean) >= 1) continue;
      const line = heading + Math.asin(lean), a = line - s * Math.PI / 2, b = line - t * Math.PI / 2;
      const p = [A.at[0] + A.r * Math.cos(a), A.at[1] + A.r * Math.sin(a)], q = [B.at[0] + B.r * Math.cos(b), B.at[1] + B.r * Math.sin(b)];
      if (!within(p) || !within(q)) continue;
      // A point corner has no arc: a line only has to leave its obstacle on one side.
      if ((A.r && !faces(A, a)) || (B.r && !faces(B, b)) || !free(p, q)) continue;
      const from = state(i, A.r ? s : 0, a), to = state(j, B.r ? t : 0, b);
      leaving[i].push(from);
      lines.push({from, to, length: Math.hypot(...minus(q, p))});
    }
  }
  const out = new Map(lines.map(line => [line.from, line]));
  const best = new Float64Array(states.length).fill(Infinity), done = new Uint8Array(states.length);
  const arc = (from, to) => {
    const {circle, side, angle} = states[from], C = circles[circle];
    if (!C.r) return 0;
    if (states[to].side !== side) return Infinity;
    const turn = side * (states[to].angle - angle), sweep = wrap(turn + 1e-9) - 1e-9;
    if (sweep > Math.PI) return Infinity;
    for (let k = 0; k <= 16; k++) {
      const at = angle + side * sweep * k / 16, p = [C.at[0] + C.r * Math.cos(at), C.at[1] + C.r * Math.sin(at)];
      if (!within(p) || !faces(C, at) || !free(p, p)) return Infinity;
    }
    return Math.max(0, sweep) * C.r;
  };
  for (const from of leaving[0]) { const {to, length} = out.get(from); best[to] = Math.min(best[to], length); }
  for (;;) {
    let current = -1;
    for (let k = 0; k < states.length; k++) if (!done[k] && best[k] < Infinity && (current < 0 || best[k] < best[current])) current = k;
    if (current < 0) return {status: 'unreachable'};
    if (states[current].circle === 1) return {status: 'found', length: best[current]};
    done[current] = 1;
    for (const from of leaving[states[current].circle]) {
      const {to, length} = out.get(from);
      if (done[to]) continue;
      const total = best[current] + arc(current, from) + length;
      if (total < best[to]) best[to] = total;
    }
  }
}
