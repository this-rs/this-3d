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
  const count = low.length / 3, order = Uint32Array.from({length: count}, (_, k) => k), middle = new Float32Array(3 * count), BINS = 16;
  for (let k = 0; k < 3 * count; k++) middle[k] = low[k] + high[k];
  const root = out.take(2), jobs = [[root, 0, count, 0]], none = () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const grow = (box, item) => { for (let c = 0; c < 3; c++) { box[c] = Math.min(box[c], low[3 * item + c]); box[3 + c] = Math.max(box[3 + c], high[3 * item + c]); } };
  const join = (box, other) => { for (let c = 0; c < 3; c++) { box[c] = Math.min(box[c], other[c]); box[3 + c] = Math.max(box[3 + c], other[3 + c]); } };
  const face = box => { const [x, y, z] = [0, 1, 2].map(c => box[3 + c] - box[c]); return x < 0 ? 0 : x * y + y * z + z * x; };
  while (jobs.length) {
    const [at, start, end, deep] = jobs.pop(), many = end - start, box = none(), from = [Infinity, Infinity, Infinity], to = [-Infinity, -Infinity, -Infinity];
    for (let k = start; k < end; k++) { grow(box, order[k]); for (let c = 0; c < 3; c++) { const v = middle[3 * order[k] + c]; from[c] = Math.min(from[c], v); to[c] = Math.max(to[c], v); } }
    // A little wider than what it holds: single precision rounds either way.
    const pad = 1e-6 * Math.max(1e-3, ...box.map(Math.abs));
    const say = (first, says) => { out.put(at, box[0] - pad, box[1] - pad, box[2] - pad, first); out.put(at + 1, box[3] + pad, box[4] + pad, box[5] + pad, says); };
    if (many <= most) { say(leaf(order.subarray(start, end)), many); continue; }
    // Parted where the two boxes would be met the least, among sixteen places along each axis; in two halves where that would
    // go too deep.
    let least = Infinity, axis = 0, cut = 0;
    const bin = (item, c) => Math.min(BINS - 1, (middle[3 * item + c] - from[c]) * BINS / (to[c] - from[c]) | 0);
    if (many <= most * 2 ** (DEEP - 1 - deep)) for (let c = 0; c < 3; c++) {
      if (!(to[c] > from[c])) continue;
      const held = new Uint32Array(BINS), boxes = Array.from({length: BINS}, none), right = new Float64Array(BINS), after = none(), before = none();
      for (let k = start; k < end; k++) { const b = bin(order[k], c); held[b]++; grow(boxes[b], order[k]); }
      let sum = 0;
      for (let b = BINS - 1; b > 0; b--) { join(after, boxes[b]); sum += held[b]; right[b] = face(after) * sum; }
      sum = 0;
      for (let b = 0; b < BINS - 1; b++) {
        join(before, boxes[b]); sum += held[b];
        const cost = face(before) * sum + right[b + 1];
        if (sum && sum < many && cost < least) { least = cost; axis = c; cut = b + 1; }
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
