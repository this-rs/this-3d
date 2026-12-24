// Numbers that a shader looks up texel by texel, as `rays-shader.js` reads them: lists of them in a texture, and trees over boxes.
import {DataTexture, FloatType, RGBAFormat} from 'three';

const WIDE = 1024;
/** How deep a tree may be: a ray keeps as many of its nodes in mind. */
const DEEP = 30;

/** A list of texels, four numbers each, and the texture that holds it. */
export function sheet() {
  let data = new Float32Array(4 * WIDE), used = 0;
  const texture = new DataTexture(null, WIDE, 1, RGBAFormat, FloatType);
  return {
    texture,
    get length() { return used; },
    clear() { used = 0; },
    /** Leaves out what was written from there on. */
    cut(at) { used = at; },
    /** Room for that many texels: where they start. */
    take(count) {
      const at = used;
      used += count;
      if (4 * used > data.length) { const more = new Float32Array(4 * WIDE * Math.ceil(Math.max(used, data.length / 2) / WIDE)); more.set(data); data = more; }
      return at;
    },
    put(at, a, b, c, d) { data[4 * at] = a; data[4 * at + 1] = b; data[4 * at + 2] = c; data[4 * at + 3] = d; },
    get(at) { return data.subarray(4 * at, 4 * at + 4); },
    /** Hands it to the graphics processor. */
    send() {
      const tall = Math.max(1, Math.ceil(used / WIDE));
      if (texture.image.height !== tall || texture.image.data?.buffer !== data.buffer) { texture.dispose(); texture.image = {data: data.subarray(0, 4 * WIDE * tall), width: WIDE, height: tall}; }
      texture.needsUpdate = true;
    },
  };
}

/** Which of `count` numbers comes first, then next, the equal ones as they are: the bits of a number of single precision go up with it. */
export function sorter(count) {
  const keys = new Float32Array(count), bits = new Uint32Array(keys.buffer), ranks = new Uint32Array(count);
  let order = new Uint32Array(count), other = new Uint32Array(count);
  return {keys, sort(live) {
    for (let k = 0; k < live; k++) { const b = bits[k]; ranks[k] = b & 0x80000000 ? ~b : b | 0x80000000; order[k] = k; }
    for (const shift of [0, 11, 22]) {
      const starts = new Uint32Array(2049);
      for (let k = 0; k < live; k++) starts[(ranks[k] >>> shift & 2047) + 1]++;
      for (let k = 0; k < 2047; k++) starts[k + 1] += starts[k];
      for (let k = 0; k < live; k++) other[starts[ranks[order[k]] >>> shift & 2047]++] = order[k];
      [order, other] = [other, order];
    }
    return order;
  }};
}

/** A tree over boxes, told by their corners in `low` and `high`, with `most` of them in a leaf: `leaf(items)` says where these start. */
export function tree(out, low, high, most, leaf) {
  const BINS = 16, count = low.length / 3, order = new Uint32Array(count), middle = new Float32Array(3 * count);
  // The box of a node, that of what each of sixteen places along an axis holds, and that of all these up to one of them; how many
  // each holds, and what those from each on would cost.
  const boxes = new Float64Array(6 * (BINS + 2)), BOX = 6 * BINS, SIDE = BOX + 6, held = new Uint32Array(BINS), right = new Float64Array(BINS + 1), from = new Float64Array(3), to = new Float64Array(3);
  for (let k = 0; k < count; k++) order[k] = k;
  for (let k = 0; k < 3 * count; k++) middle[k] = low[k] + high[k];
  /** Makes a box as large as an item asks for, or as another does; the first that comes is all of it. */
  const grow = (at, item, first) => {
    for (let c = 0; c < 3; c++) {
      const a = low[3 * item + c], b = high[3 * item + c];
      if (first || a < boxes[at + c]) boxes[at + c] = a;
      if (first || b > boxes[at + 3 + c]) boxes[at + 3 + c] = b;
    }
  };
  const join = (at, other, first) => {
    for (let c = 0; c < 3; c++) {
      if (first || boxes[other + c] < boxes[at + c]) boxes[at + c] = boxes[other + c];
      if (first || boxes[other + 3 + c] > boxes[at + 3 + c]) boxes[at + 3 + c] = boxes[other + 3 + c];
    }
  };
  const face = at => { const x = boxes[at + 3] - boxes[at], y = boxes[at + 4] - boxes[at + 1], z = boxes[at + 5] - boxes[at + 2]; return x * y + y * z + z * x; };
  const bin = (item, c) => Math.min(BINS - 1, (middle[3 * item + c] - from[c]) * BINS / (to[c] - from[c]) | 0);
  const root = out.take(2), jobs = [[root, 0, count, 0]];
  while (jobs.length) {
    const [at, start, end, deep] = jobs.pop(), many = end - start;
    from.fill(Infinity); to.fill(-Infinity);
    for (let k = start; k < end; k++) { const item = order[k]; grow(BOX, item, k === start); for (let c = 0; c < 3; c++) { const v = middle[3 * item + c]; if (v < from[c]) from[c] = v; if (v > to[c]) to[c] = v; } }
    const [x, y, z, u, v, w] = boxes.subarray(BOX, BOX + 6);
    // A little wider than what it holds: single precision rounds either way.
    const pad = 1e-6 * Math.max(1e-3, Math.abs(x), Math.abs(y), Math.abs(z), Math.abs(u), Math.abs(v), Math.abs(w));
    const say = (first, says) => { out.put(at, x - pad, y - pad, z - pad, first); out.put(at + 1, u + pad, v + pad, w + pad, says); };
    if (many <= most) { say(leaf(order.subarray(start, end)), many); continue; }
    // Parted where the two boxes would be met the least, among sixteen places along each axis; in two halves where that would
    // go too deep. A place that holds nothing parts them as the one before it does.
    let least = Infinity, axis = 0, cut = 0;
    if (many <= most * 2 ** (DEEP - 1 - deep)) for (let c = 0; c < 3; c++) {
      if (!(to[c] > from[c])) continue;
      held.fill(0);
      for (let k = start; k < end; k++) { const item = order[k], b = bin(item, c); grow(6 * b, item, held[b]++ === 0); }
      let sum = 0;
      for (let b = BINS - 1; b > 0; b--) { if (held[b]) { join(SIDE, 6 * b, sum === 0); sum += held[b]; right[b] = face(SIDE) * sum; } else right[b] = sum ? right[b + 1] : 0; }
      sum = 0;
      for (let b = 0; b < BINS - 1; b++) {
        if (!held[b]) continue;
        join(SIDE, 6 * b, sum === 0); sum += held[b];
        const cost = face(SIDE) * sum + right[b + 1];
        if (sum < many && cost < least) { least = cost; axis = c; cut = b + 1; }
      }
    }
    let half = start;
    if (least < Infinity) for (let k = start; k < end; k++) if (bin(order[k], axis) < cut) { const item = order[k]; order[k] = order[half]; order[half++] = item; }
    if (half === start) {
      axis = [0, 1, 2].reduce((a, b) => to[b] - from[b] > to[a] - from[a] ? b : a);
      order.subarray(start, end).sort((a, b) => middle[3 * a + axis] - middle[3 * b + axis] || a - b);
      half = start + (many >> 1);
    }
    const under = out.take(4);
    say(under, -axis);
    jobs.push([under + 2, half, end, deep + 1], [under, start, half, deep + 1]);
  }
  return root;
}
