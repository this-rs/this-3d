// What a ray of a document goes through before it meets a surface, its effects, written where `rays-shader.js` reads it: four
// texels for each thing there is, what of water and of mist does not fit in them, and the tree over them all.
// `scene-effects.js` says what they are at the moment of a picture. crates/optics/src/gpu.rs writes the same.
import {Matrix4} from 'three';
import {tree} from './rays-sheet.js';

const LAYER = 4, SQUARE = 0, LAID = 1, PIECE = 2, SEA = 3, MIST = 4, RIM = 5, ADDS = 8, MARK = 16, NONE = [0, 0, 0, 0];
const plus = (a, b, by = 1) => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const axis = ({elements: e}, k, by = 1) => [e[4 * k] * by, e[4 * k + 1] * by, e[4 * k + 2] * by], inverse = new Matrix4();

/** The way from the world to a frame, a texel for each of its axes, the last number of each telling where the middle of it is. */
function into(matrix) {
  const b = inverse.copy(matrix).invert().elements, middle = axis(matrix, 3);
  return [0, 1, 2].map(r => [b[r], b[4 + r], b[8 + r], middle[r]]);
}

/**
 * Writes what `effects` are at this moment at the end of `out`, a list of texels. `shell(object)` says which solid the one around
 * a node is, and the box that holds it. Returns where they start, where the tree over them does, and how many they are.
 */
export function writeLayers(out, effects, shell) {
  const first = out.length, low = [], high = [], parts = [];
  /** The number of what is written, in the fourth place of its first texel, and the corners of the box that holds it. */
  const add = (kind, {adds = false, mark = 0}, [a, b, c, d], from, to) => {
    const at = out.take(LAYER);
    out.put(at, a[0], a[1], a[2], kind + (adds ? ADDS : 0) + MARK * mark); out.put(at + 1, ...b); out.put(at + 2, ...c); out.put(at + 3, ...d);
    low.push(...from); high.push(...to);
    return at;
  };
  /** One that is told by more, in a frame of its own, `half` as large each way. */
  const whole = (kind, matrix, half, rows) => {
    const middle = axis(matrix, 3), reach = [0, 1, 2].map(c => half.reduce((sum, wide, k) => sum + Math.abs(matrix.elements[4 * k + c]) * wide, 0));
    parts.push([add(kind, {}, [NONE, NONE, NONE, NONE], plus(middle, reach, -1), plus(middle, reach)), kind, [...into(matrix), ...rows]]);
  };
  effects.layers({
    square(at, half, {seed, light, share, ...says}) { const reach = Math.hypot(...half); add(SQUARE, says, [at, [...half, 0, seed], NONE, [...light, share]], at.map(v => v - reach), at.map(v => v + reach)); },
    laid(matrix, [w, h], {seed, light, share, ...says}) {
      const at = axis(matrix, 3), x = axis(matrix, 0, w), y = axis(matrix, 1, h), normal = cross(x, y), across = cross(y, normal), up = cross(normal, x), reach = x.map((v, c) => Math.abs(v) + Math.abs(y[c]));
      // What tells how far along each of its two sides a place of its plane is.
      add(LAID, says, [at, [...plus([0, 0, 0], across, 1 / dot(across, x)), seed], [...plus([0, 0, 0], up, 1 / dot(up, y)), 0], [...light, share]], plus(at, reach, -1), plus(at, reach));
    },
    piece([a, b, c], fades, {light, ...says}) { add(PIECE, says, [a, [...b, fades[0]], [...c, fades[1]], [...light, fades[2]]], a.map((v, k) => Math.min(v, b[k], c[k])), a.map((v, k) => Math.max(v, b[k], c[k]))); },
    sea(matrix, {size: [w, l], segments, waves, color, deep, sky, horizon, depth, opacity, foam, tall}) {
      const each = k => waves.map(wave => wave[k]);
      whole(SEA, matrix, [w / 2, each(2).reduce((sum, v) => sum + Math.abs(v), 0), l / 2], [[...axis(matrix, 0), w], [...axis(matrix, 1), l], [...axis(matrix, 2), segments], [...each(0), depth], [...each(1), opacity], [...each(2), foam], [...each(3), tall], [...color, 0], [...deep, 0], [...sky, 0], [...horizon, 0]]);
    },
    mist(matrix, {half, light, color, dense, noise, shafts, seed}) { whole(MIST, matrix, half, [[...half, dense], [...light, noise], [...color, shafts], [seed, 0, 0, 0]]); },
    rim(object, {color, strength, power}) { const {solid, from, to} = shell(object); add(RIM, {adds: true}, [[solid, 0, 0], [strength, power, 0, 0], NONE, [...color, 1]], from, to); },
  });
  const many = low.length / 3;
  for (const [at, kind, rows] of parts) { const part = out.take(rows.length); out.put(at, part, 0, 0, kind); rows.forEach((row, k) => out.put(part + k, ...row)); }
  return [first, many ? tree(out, Float32Array.from(low), Float32Array.from(high), 1, ([item]) => item) : 0, many];
}
