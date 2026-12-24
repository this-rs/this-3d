// What moves an asset, as its file says it: its bones and the nodes that a clip moves, with all that they hang from, and what
// each clip does to them. Nothing is decoded nor drawn, so two revisions are told apart before either of them is shown.
const SIZES = {SCALAR: 1, VEC3: 3, VEC4: 4}, PATHS = {translation: 3, rotation: 4, scale: 3};
// Metres, or parts of a turn, of a size, of a shape: what a program that writes a file again may round by, and no eye tells.
const ALIKE = 1e-5;
const fail = message => { throw new TypeError('asset motion: ' + message); };

/** The matrix that a node rests by, whichever way its file has it, as twelve numbers by columns. */
function restOf({matrix, translation: [a, b, c] = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: [p, q, r] = [1, 1, 1]}) {
  if (matrix) return [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14].map(k => matrix[k]);
  const n = 2 / (x * x + y * y + z * z + w * w);
  return [(1 - n * (y * y + z * z)) * p, n * (x * y + z * w) * p, n * (x * z - y * w) * p, n * (x * y - z * w) * q, (1 - n * (x * x + z * z)) * q, n * (y * z + x * w) * q, n * (x * z + y * w) * r, n * (y * z - x * w) * r, (1 - n * (x * x + y * y)) * r, a, b, c];
}
/** What a track is at a moment: held before its first key and after its last, straight in between, by the shorter way for a turn. */
function valueAt({times, values, size, step, turn}, time) {
  let k = 0;
  while (k + 1 < times.length && times[k + 1] <= time) k++;
  const from = values.slice(size * k, size * k + size);
  if (step || k + 1 === times.length || time <= times[0]) return from;
  const to = values.slice(size * (k + 1), size * (k + 2)), t = (time - times[k]) / (times[k + 1] - times[k]);
  if (!turn) return from.map((v, i) => v + (to[i] - v) * t);
  let cos = from.reduce((sum, v, i) => sum + v * to[i], 0);
  const sign = cos < 0 ? -1 : 1, angle = Math.acos(Math.min(1, cos *= sign)), sin = Math.sin(angle), [a, b] = sin < 1e-6 ? [1 - t, t] : [Math.sin((1 - t) * angle) / sin, Math.sin(t * angle) / sin];
  return from.map((v, i) => a * v + sign * b * to[i]);
}

/** Of the bytes of an approved GLB: `{nodes, clips}`, by their names. */
export function motionOf(bytes) {
  const length = new DataView(bytes).getUint32(12, true), doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length))), {nodes: list, meshes, skins = [], animations = [], accessors, bufferViews} = doc, times = new Map(), above = new Map();
  const floats = index => {
    const {bufferView, byteOffset = 0, count, type} = accessors[index], {byteOffset: start = 0, byteStride} = bufferViews[bufferView], size = SIZES[type], stride = byteStride ?? 4 * size, data = new DataView(bytes, 28 + length + start + byteOffset);
    return Float32Array.from({length: count * size}, (_, k) => data.getFloat32(Math.floor(k / size) * stride + 4 * (k % size), true));
  };
  list.forEach(({name, children = []}, index) => { times.set(name, (times.get(name) ?? 0) + 1); for (const child of children) above.set(child, index); });
  const moving = new Set([...skins.flatMap(({joints}) => joints), ...animations.flatMap(({channels}) => channels.map(({target}) => target.node))]);
  for (const index of moving) if (!list[index].name || times.get(list[index].name) > 1) fail(`node ${index} is a bone or is moved by a clip, and has no name of its own`);
  // One that only holds others up may go without a name: it is then told by its place under the one that has.
  const called = index => { const {name} = list[index], up = above.get(index); return name && times.get(name) === 1 ? name : (up === undefined ? '' : called(up)) + '/' + (up === undefined ? doc.scenes[0].nodes : list[up].children).indexOf(index); };
  const nodes = new Map();
  for (const index of moving) for (let at = index; at !== undefined && !nodes.has(called(at)); at = above.get(at)) nodes.set(called(at), {parent: above.has(at) ? called(above.get(at)) : null, rest: restOf(list[at])});
  const clips = new Map(animations.map(({name, channels, samplers}) => {
    const tracks = new Map();
    let seconds = 0;
    for (const {sampler, target: {node, path}} of channels) {
      const {input, output, interpolation = 'LINEAR'} = samplers[sampler], at = floats(input), values = floats(output), step = interpolation === 'STEP';
      seconds = Math.max(seconds, at.at(-1));
      if (path !== 'weights') { tracks.set(called(node) + '.' + path, {times: at, values, size: PATHS[path], step, turn: path === 'rotation'}); continue; }
      const names = meshes[list[node].mesh].extras.targetNames;
      names.forEach((shape, k) => tracks.set(called(node) + '.' + shape, {times: at, values: Float32Array.from(at, (_, i) => values[i * names.length + k]), size: 1, step}));
    }
    return [name, {seconds, tracks}];
  }));
  return {nodes, clips};
}

/**
 * Refuses, by the first thing that is not the same, an asset that would not stand as another does at each moment of each clip: all
 * its bones, hung and at rest the same way, and all its clips, each as long and with the same nodes in the same places. It may
 * have more bones and more clips.
 */
export function requireSameMotion(before, after) {
  for (const [name, {parent, rest}] of before.nodes) {
    const other = after.nodes.get(name) ?? fail('no bone is called ' + name);
    if (other.parent !== parent) fail(`${name} hangs from ${other.parent ?? 'nothing'}, not from ${parent ?? 'nothing'}`);
    if (!rest.every((v, k) => Math.abs(v - other.rest[k]) <= ALIKE)) fail(`${name} does not rest where it did`);
  }
  for (const [name, {seconds, tracks}] of before.clips) {
    const other = after.clips.get(name) ?? fail('no clip is called ' + name), more = [...other.tracks.keys()].find(track => !tracks.has(track));
    if (!(Math.abs(other.seconds - seconds) <= ALIKE)) fail(`clip ${name} lasts ${other.seconds} s, not ${seconds}`);
    if (more !== undefined) fail(`clip ${name} moves ${more}, which it did not`);
    for (const [track, mine] of tracks) {
      const theirs = other.tracks.get(track) ?? fail(`clip ${name} does not move ${track}`), keys = [...new Set([...mine.times, ...theirs.times])].sort((a, b) => a - b);
      // Two that go straight from key to key are one if they are at all their keys, and half-way between them.
      for (const time of keys.flatMap((at, k) => k ? [(keys[k - 1] + at) / 2, at] : [at])) {
        const [a, b] = [mine, theirs].map(one => valueAt(one, time)), sign = mine.turn && a.reduce((sum, v, k) => sum + v * b[k], 0) < 0 ? -1 : 1;
        if (!a.every((v, k) => Math.abs(v - sign * b[k]) <= ALIKE)) fail(`clip ${name} has ${track} elsewhere at ${Number(time.toFixed(4))} s`);
      }
    }
  }
}
