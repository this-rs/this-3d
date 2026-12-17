// Shared Web admission for fixed standalone convex hulls (#166). No backend call.
// Coordinates are collider-local metres. The thresholds define this bounded
// witness, not a promise that all mathematically nonzero hulls are supported.
const MAX_POINTS = 32;
const MAX_COORDINATE = 100;
const MIN_EDGE = 1e-3;
const MIN_THICKNESS = 1e-6;
const RELATIVE_THICKNESS = 1e-5;

const subtract = (a, b) => a.map((n, i) => n - b[i]);
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export function admitFixedConvexPoints(points) {
  if (!Array.isArray(points)) return false;
  const count = points.length;
  if (!Number.isInteger(count) || count < 4 || count > MAX_POINTS) return false;
  const quantized = [];
  // A direct JS caller can supply array iterators unrelated to the numeric
  // length. Read only the captured point count and exactly three coordinates.
  for (let i = 0; i < count; i++) {
    const point = points[i];
    if (!Array.isArray(point) || point.length !== 3) return false;
    const rounded = [];
    for (let axis = 0; axis < 3; axis++) {
      const n = point[axis];
      if (!Number.isFinite(n) || Math.abs(n) > MAX_COORDINATE) return false;
      rounded.push(Math.fround(n));
    }
    quantized.push(rounded);
  }
  // Check the geometry the f32 backend actually receives. Sorting copies gives
  // a deterministic frame and tie-breaks without mutating the caller's points.
  quantized.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  if (quantized.some((p, i) => i && p.every((n, axis) => n === quantized[i - 1][axis]))) {
    return false;
  }

  const offsets = quantized.slice(1).map((p) => subtract(p, quantized[0]));
  let edge = offsets[0], edge2 = 0;
  for (const p of offsets) {
    const length2 = dot(p, p);
    if (length2 > edge2) { edge = p; edge2 = length2; }
  }
  const length = Math.sqrt(edge2);
  if (length < MIN_EDGE) return false;
  const thickness = Math.max(MIN_THICKNESS, length * RELATIVE_THICKNESS);
  let normal = [0, 0, 0], area2 = 0;
  for (const p of offsets) {
    const n = cross(edge, p);
    const size2 = dot(n, n);
    if (size2 > area2) { normal = n; area2 = size2; }
  }
  const area = Math.sqrt(area2);
  if (area <= length * thickness) return false;
  return offsets.some((p) => Math.abs(dot(normal, p)) > area * thickness) ? quantized : false;
}

export const validateFixedConvexPoints = (points) => !!admitFixedConvexPoints(points);
