// What a ray of a document goes through before it meets a surface, its effects, written where `rays-shader.js` reads it: four
// texels for each thing there is, what of water and of mist does not fit in them, the tree over all but the squares that face the
// picture, that over them all for rays that were turned, and the squares by the places of the picture. `scene-effects.js` says what they are at the moment of
// a picture. crates/optics/src/gpu.rs writes the same.
import {Matrix4} from 'three';
import {sorter, tree} from './rays-sheet.js';

const LAYER = 4, SQUARE = 0, LAID = 1, PIECE = 2, SEA = 3, MIST = 4, RIM = 5, ADDS = 8, MARK = 16, NONE = [0, 0, 0, 0];
const plus = (a, b, by = 1) => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const axis = ({elements: e}, k, by = 1) => [e[4 * k] * by, e[4 * k + 1] * by, e[4 * k + 2] * by], inverse = new Matrix4();

/** The way from the world to a frame, a texel for each of its axes, the last number of each telling where the middle of it is. */
function into(matrix) {
  const b = inverse.copy(matrix).invert().elements, middle = axis(matrix, 3);
  return [0, 1, 2].map(r => [b[r], b[4 + r], b[8 + r], middle[r]]);
}

/** In how many places a picture is parted, across and up, and how much wider a square is taken for than it is, in them. */
const ACROSS = 32, UP = 18, AROUND = .02;
/**
 * The squares that a ray of the `camera` may go through on its way from it, by where it is in the picture: for each place, two in
 * a texel, where its list starts and how long that is; then the lists, four numbers in a texel, each from the nearest on. Of two
 * that are as far the later one comes first. `squares` are where each is, half of its sides, and its number.
 */
function placed(out, squares, camera) {
  const m = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements, {keys, sort} = sorter(squares.length), seen = squares.map(([[x, y, z]]) => [0, 1, 2].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r])), lists = Array.from({length: ACROSS * UP}, () => []);
  // Those that are as far keep the order they are given in.
  for (let k = 0; k < squares.length; k++) keys[k] = -seen[squares.length - 1 - k][2];
  const order = sort(squares.length), spread = (middle, half, count) => [Math.max(0, Math.floor((middle - half + 1) / 2 * count - AROUND)), Math.min(count - 1, Math.floor((middle + half + 1) / 2 * count + AROUND))];
  for (let n = 0; n < squares.length; n++) {
    const k = squares.length - 1 - order[n], [x, y, z] = seen[k], [, [w, h], item] = squares[k], far = p[11] * z + p[15];
    if (-z < camera.near) continue;
    const [left, right] = spread((p[0] * x + p[8] * z + p[12]) / far, w * p[0] / far, ACROSS), [low, high] = spread((p[5] * y + p[9] * z + p[13]) / far, h * p[5] / far, UP);
    for (let j = low; j <= high; j++) for (let i = left; i <= right; i++) lists[ACROSS * j + i].push(item);
  }
  const first = out.take(lists.length / 2), from = out.take(Math.ceil(lists.reduce((sum, list) => sum + list.length, 0) / 4)), all = lists.flat();
  let start = 4 * from;
  for (let k = 0; k < lists.length; k += 2) { const [a, b] = [lists[k].length, lists[k + 1].length]; out.put(first + k / 2, start, a, start + a, b); start += a + b; }
  for (let k = 0; k < all.length; k += 4) out.put(from + k / 4, all[k], all[k + 1] ?? 0, all[k + 2] ?? 0, all[k + 3] ?? 0);
  return [first, ACROSS, UP];
}

/**
 * Writes what `effects` are at this moment at the end of `out`, a list of texels. `shell(object)` says which solid the one around
 * a node is, and the box that holds it, and `turns` whether anything sends a ray another way. Returns where they start, where the
 * tree over them all does, or zero where no ray asks for it, how many they are and where the tree over all but the squares does
 * (`over`); and where the places of the picture start, and how many they are (`places`).
 */
export function writeLayers(out, effects, shell, turns) {
  const first = out.length, low = [], high = [], parts = [], squares = [], others = [];
  /** The number of what is written, in the fourth place of its first texel, and the corners of the box that holds it. */
  const add = (kind, {adds = false, mark = 0}, [a, b, c, d], from, to) => {
    const at = out.take(LAYER);
    out.put(at, a[0], a[1], a[2], kind + (adds ? ADDS : 0) + MARK * mark); out.put(at + 1, ...b); out.put(at + 2, ...c); out.put(at + 3, ...d);
    if (kind !== SQUARE) others.push(low.length / 3);
    low.push(...from); high.push(...to);
    return at;
  };
  /** One that is told by more, in a frame of its own, `half` as large each way. */
  const whole = (kind, matrix, half, rows) => {
    const middle = axis(matrix, 3), reach = [0, 1, 2].map(c => half.reduce((sum, wide, k) => sum + Math.abs(matrix.elements[4 * k + c]) * wide, 0));
    parts.push([add(kind, {}, [NONE, NONE, NONE, NONE], plus(middle, reach, -1), plus(middle, reach)), kind, [...into(matrix), ...rows]]);
  };
  effects.layers({
    square(at, half, {seed, light, share, ...says}) { const reach = Math.hypot(...half); squares.push([at, half, low.length / 3]); add(SQUARE, says, [at, [...half, 0, seed], NONE, [...light, share]], at.map(v => v - reach), at.map(v => v + reach)); },
    laid(matrix, [w, h], {seed, light, share, ...says}) {
      const at = axis(matrix, 3), x = axis(matrix, 0, w), y = axis(matrix, 1, h), normal = cross(x, y), across = cross(y, normal), up = cross(normal, x), reach = x.map((v, c) => Math.abs(v) + Math.abs(y[c]));
      // What tells how far along each of its two sides a place of its plane is.
      add(LAID, says, [at, [...plus([0, 0, 0], across, 1 / dot(across, x)), seed], [...plus([0, 0, 0], up, 1 / dot(up, y)), 0], [...light, share]], plus(at, reach, -1), plus(at, reach));
    },
    piece([a, b, c], fades, {light, ...says}) { add(PIECE, says, [a, [...b, fades[0]], [...c, fades[1]], [...light, fades[2]]], a.map((v, k) => Math.min(v, b[k], c[k])), a.map((v, k) => Math.max(v, b[k], c[k]))); },
    sea(matrix, {size: [w, l], segments, waves, color, deep, sky, horizon, depth, opacity, foam, tall}) {
      // Keep the first three directions in the fixed record. The alpha
      // of the first colour bounds the optional five more directions.
      const each = k => [waves[0][k], waves[1][k], waves[2][k]];
      const bound = group => group.reduce((sum, wave) => sum + Math.abs(wave[2]), 0);
      const extra = waves.slice(3);
      whole(SEA, matrix, [w / 2, bound(waves), l / 2], [
        [...axis(matrix, 0), w], [...axis(matrix, 1), l], [...axis(matrix, 2), segments],
        [...each(0), depth], [...each(1), opacity], [...each(2), foam], [...each(3), tall],
        [...color, bound(extra)], [...deep, 0], [...sky, 0], [...horizon, 0], ...extra,
      ]);
    },
    mist(matrix, {half, light, color, dense, noise, shafts, seed}) { whole(MIST, matrix, half, [[...half, dense], [...light, noise], [...color, shafts], [seed, 0, 0, 0]]); },
    rim(object, {color, strength, power}) { const {solid, from, to} = shell(object); add(RIM, {adds: true}, [[solid, 0, 0], [strength, power, 0, 0], NONE, [...color, 1]], from, to); },
  });
  const many = low.length / 3;
  for (const [at, kind, rows] of parts) { const part = out.take(rows.length); out.put(at, part, 0, 0, kind); rows.forEach((row, k) => out.put(part + k, ...row)); }
  /** The tree over some of them. */
  const over = items => items.length ? tree(out, ...[low, high].map(ends => Float32Array.from({length: 3 * items.length}, (_, k) => ends[3 * items[k / 3 | 0] + k % 3])), 1, ([k]) => items[k]) : 0;
  const rest = over(others), all = !turns ? 0 : squares.length ? over(Array.from({length: many}, (_, k) => k)) : rest;
  return {over: [first, all, many, rest], places: squares.length ? placed(out, squares, effects.eye) : [0, 1, 1]};
}
