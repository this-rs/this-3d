// The skin of a convex solid cut in small pieces, and where an upright line goes through it. With sums, products, quotients and
// square roots, and sines that are the same everywhere: a body is as round in one engine as in another.
import {cosine, sine} from './portable-math.js';

// A piece is no wider than so much of the solid.
const FINE = 1 / 8;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], long = v => Math.sqrt(dot(v, v)), by = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
const turned = ([x, y, z, w], [a, b, c]) => { const p = 2 * (y * c - z * b), q = 2 * (z * a - x * c), r = 2 * (x * b - y * a); return [a + w * p + y * r - z * q, b + w * q + z * p - x * r, c + w * r + x * q - y * p]; };

// The planes round a hull, each with its corners in turn: those through three points that have all the others on one side.
const hulls = new WeakMap();
function facesOf(points) {
  if (hulls.has(points)) return hulls.get(points);
  const faces = [], wide = Math.max(...points.map(long));
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) for (let k = j + 1; k < points.length; k++) {
    const raw = cross(minus(points[j], points[i]), minus(points[k], points[i])), size = long(raw);
    if (size < 1e-12 * wide * wide) continue;
    let way = by(raw, 1 / size), far = dot(way, points[i]), most = 0, least = 0;
    for (const p of points) { const over = dot(way, p) - far; most = Math.max(most, over); least = Math.min(least, over); }
    if (most > 1e-7 * wide && least < -1e-7 * wide) continue;
    if (most > 1e-7 * wide) { way = by(way, -1); far = -far; }
    if (faces.some(face => dot(way, face.way) > 1 - 1e-12 && Math.abs(far - face.far) < 1e-7 * wide)) continue;
    // Its corners, one after the other: from each, the next is the one that leaves all the others on the same side.
    const on = points.filter(p => Math.abs(dot(way, p) - far) < 1e-7 * wide), corners = [];
    let at = on.reduce((first, p) => p[0] < first[0] || p[0] === first[0] && (p[1] < first[1] || p[1] === first[1] && p[2] < first[2]) ? p : first);
    do {
      corners.push(at);
      let next = null;
      for (const p of on) { if (p === at) continue; if (next === null) { next = p; continue; } const side = dot(cross(minus(next, at), minus(p, at)), way); if (side < 0 || side === 0 && long(minus(p, at)) > long(minus(next, at))) next = p; }
      at = next;
    } while (at !== corners[0] && corners.length < on.length);
    faces.push({way, far, corners});
  }
  hulls.set(points, faces);
  return faces;
}

const kept = new Map();
/** `{places, ways, areas, bends}`: the middle of each piece, the way out of it, its area, and half of how far it bulges, in the frame of the solid. */
export function skinOf(shape) {
  const key = JSON.stringify(shape);
  if (kept.has(key)) return kept.get(key);
  const places = [], ways = [], areas = [], bends = [], add = (place, way, area, bend = 0) => { places.push(...place); ways.push(...way); areas.push(area); bends.push(bend); };
  const sheet = (corner, a, b, way, fine) => {
    const n = Math.max(1, Math.ceil(long(a) / fine - 1e-9)), m = Math.max(1, Math.ceil(long(b) / fine - 1e-9)), area = long(cross(a, b)) / (n * m);
    for (let i = 0; i < n; i++) for (let k = 0; k < m; k++) add([0, 1, 2].map(c => corner[c] + a[c] * (i + .5) / n + b[c] * (k + .5) / m), way, area);
  };
  // A cube blown up to a ball: `m` by `m` pieces on each of its six sides. Those that look up go `up`, the others down.
  const ball = (radius, up) => {
    const m = 6, found = [];
    for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) for (let i = 0; i < m; i++) for (let k = 0; k < m; k++) {
      // Evenly in angle, or nearly: the corners of a side are not that much smaller.
      const at = (u, v) => { const p = [0, 0, 0], bend = t => t * (1.27 - .27 * t * t); p[axis] = sign; p[(axis + 1) % 3] = bend(2 * u / m - 1); p[(axis + 2) % 3] = bend(2 * v / m - 1); return by(p, 1 / long(p)); };
      const a = at(i, k), b = at(i + 1, k), c = at(i + 1, k + 1), d = at(i, k + 1), one = cross(minus(b, a), minus(c, a)), two = cross(minus(c, a), minus(d, a));
      const middle = [0, 1, 2].map(q => a[q] + b[q] + c[q] + d[q]), way = by(middle, 1 / long(middle));
      found.push([way, (long(one) + long(two)) / 2]);
    }
    const all = 4 * Math.PI / found.reduce((sum, [, area]) => sum + area, 0);
    // As much of a ball is under any height as that height goes: the middle of a piece is half as deep as its rim.
    for (const [way, area] of found) { const bend = radius * area * all / (4 * Math.PI), place = by(way, radius - bend); if (up) place[1] += way[1] > 0 ? up : -up; add(place, way, area * all * radius * radius, bend); }
  };
  const round = (radius, half, fine, ends) => {
    const n = Math.max(24, Math.ceil(2 * Math.PI * radius / fine)), m = Math.max(1, Math.ceil(2 * half / fine - 1e-9)), wide = Math.PI / n, middle = radius * (1 - wide * wide / 6);
    for (let i = 0; i < n; i++) { const angle = 2 * Math.PI * (i + .5) / n, way = [cosine(angle), 0, sine(angle)]; for (let k = 0; k < m; k++) add([middle * way[0], half * (2 * (k + .5) / m - 1), middle * way[2]], way, 4 * Math.PI * radius * half / (n * m), radius * wide * wide / 4); }
    if (!ends) return;
    const rings = Math.max(2, Math.ceil(radius / fine));
    for (let r = 0; r < rings; r++) {
      const from = radius * r / rings, to = radius * (r + 1) / rings, count = 6 * r + 4, mean = 2 / 3 * (to * to * to - from * from * from) / (to * to - from * from);
      for (let i = 0; i < count; i++) { const angle = 2 * Math.PI * (i + .5) / count, x = mean * cosine(angle), z = mean * sine(angle); for (const y of [-1, 1]) add([x, y * half, z], [0, y, 0], Math.PI * (to * to - from * from) / count); }
    }
  };
  const {kind} = shape;
  if (kind === 'box') {
    const h = shape.halfExtents, fine = 2 * Math.max(...h) * FINE;
    for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
      const a = [0, 0, 0], b = [0, 0, 0], way = [0, 0, 0], corner = h.map(v => -v), p = (axis + 1) % 3, q = (axis + 2) % 3;
      way[axis] = sign; corner[axis] = sign * h[axis]; a[p] = 2 * h[p]; b[q] = 2 * h[q]; sheet(corner, a, b, way, fine);
    }
  } else if (kind === 'sphere') ball(shape.radius, 0);
  else if (kind === 'capsule') { ball(shape.radius, shape.halfHeight); round(shape.radius, shape.halfHeight, 2 * (shape.radius + shape.halfHeight) * FINE, false); }
  else if (kind === 'cylinder') round(shape.radius, shape.halfHeight, 2 * Math.max(shape.radius, shape.halfHeight) * FINE, true);
  else if (kind === 'convexHull') {
    const fine = 2 * Math.max(...shape.points.map(long)) * FINE;
    for (const {way, corners} of facesOf(shape.points)) for (let i = 1; i + 1 < corners.length; i++) {
      const [a, b, c] = [corners[0], corners[i], corners[i + 1]], ab = minus(b, a), ac = minus(c, a), n = Math.max(1, Math.ceil(Math.max(long(ab), long(ac), long(minus(c, b))) / fine)), area = long(cross(ab, ac)) / (2 * n * n);
      const put = (u, v) => add([0, 1, 2].map(k => a[k] + ab[k] * u / n + ac[k] * v / n), way, area);
      for (let p = 0; p < n; p++) for (let q = 0; p + q < n; q++) { put(p + 1 / 3, q + 1 / 3); if (p + q + 1 < n) put(p + 2 / 3, q + 2 / 3); }
    }
  } else throw new RangeError('No skin is known for a solid of kind ' + kind);
  const skin = {places: Float64Array.from(places), ways: Float64Array.from(ways), areas: Float64Array.from(areas), bends: Float64Array.from(bends)};
  if (kept.size >= 256) kept.delete(kept.keys().next().value);
  kept.set(key, skin);
  return skin;
}

/** The three rows of a rotation: how far each axis of a solid goes along x, along y and along z. */
export const rowsOf = ([x, y, z, w]) => [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
/** A solid where it stands, as `through` reads it, and the box around it. */
export function placeOf({shape, position, rotation}) {
  const rows = rowsOf(rotation), {kind} = shape;
  let low, high;
  if (kind === 'convexHull') {
    const all = shape.points.map(p => turned(rotation, p)); low = [0, 1, 2].map(k => position[k] + Math.min(...all.map(p => p[k]))); high = [0, 1, 2].map(k => position[k] + Math.max(...all.map(p => p[k])));
  } else {
    const half = rows.map(row => kind === 'box' ? Math.abs(row[0]) * shape.halfExtents[0] + Math.abs(row[1]) * shape.halfExtents[1] + Math.abs(row[2]) * shape.halfExtents[2] : kind === 'sphere' ? shape.radius
      : kind === 'capsule' ? shape.radius + Math.abs(row[1]) * shape.halfHeight : shape.radius * Math.sqrt(Math.max(0, 1 - row[1] * row[1])) + Math.abs(row[1]) * shape.halfHeight);
    low = position.map((v, k) => v - half[k]); high = position.map((v, k) => v + half[k]);
  }
  return {shape, position, rows, low, high, faces: kind === 'convexHull' ? facesOf(shape.points) : null};
}
/** The heights at which the upright through (x, z) goes into a solid and out of it, or null. */
export function through({shape, position, rows, faces}, x, z) {
  // The line in the frame of the solid: `o` where it is at the height of its middle, `d` the way up.
  const a = x - position[0], c = z - position[2], o = [rows[0][0] * a + rows[2][0] * c, rows[0][1] * a + rows[2][1] * c, rows[0][2] * a + rows[2][2] * c], d = rows[1], {kind} = shape;
  let from = -Infinity, to = Infinity;
  const slab = (at, way, low, high) => {
    if (Math.abs(way) < 1e-12) { if (at < low || at > high) to = -Infinity; return; }
    const p = (low - at) / way, q = (high - at) / way; from = Math.max(from, Math.min(p, q)); to = Math.min(to, Math.max(p, q));
  };
  const tube = radius => {
    const e = d[0] * d[0] + d[2] * d[2], f = o[0] * d[0] + o[2] * d[2], g = o[0] * o[0] + o[2] * o[2] - radius * radius;
    if (e < 1e-24) { if (g > 0) to = -Infinity; return; }
    const root = f * f - e * g; if (root < 0) { to = -Infinity; return; }
    const r = Math.sqrt(root); from = Math.max(from, (-f - r) / e); to = Math.min(to, (r - f) / e);
  };
  if (kind === 'box') for (let k = 0; k < 3; k++) slab(o[k], d[k], -shape.halfExtents[k], shape.halfExtents[k]);
  else if (kind === 'cylinder') { tube(shape.radius); slab(o[1], d[1], -shape.halfHeight, shape.halfHeight); }
  else if (kind === 'convexHull') for (const {way, far} of faces) {
    const speed = dot(way, d), room = far - dot(way, o);
    if (Math.abs(speed) < 1e-12) { if (room < 0) to = -Infinity; } else if (speed > 0) to = Math.min(to, room / speed); else from = Math.max(from, room / speed);
  } else {
    const up = kind === 'capsule' ? shape.halfHeight : 0;
    if (up > 0) { tube(shape.radius); slab(o[1], d[1], -up, up); if (!(from <= to)) { from = Infinity; to = -Infinity; } } else { from = Infinity; to = -Infinity; }
    for (const middle of up > 0 ? [-up, up] : [0]) {
      const p = [o[0], o[1] - middle, o[2]], f = dot(p, d), root = f * f - dot(p, p) + shape.radius * shape.radius;
      if (root >= 0) { const r = Math.sqrt(root); from = Math.min(from, -f - r); to = Math.max(to, r - f); }
    }
  }
  return from <= to ? [position[1] + from, position[1] + to] : null;
}
