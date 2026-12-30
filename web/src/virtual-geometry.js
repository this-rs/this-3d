import {createGallery, toldOf} from './virtual-geometry-pictures.js';
import {frame, modules} from './virtual-geometry-program.js';

export {openPictures, shelfOf} from './virtual-geometry-pictures.js';

/** What a file of clusters begins with, and its edition; and how many words of 32 bits its nodes, its clusters and its head are. */
const MAGIC = 0x53554c43, EDITION = 3, HEAD = 32, NODE = 96, CLUSTER = 20, TABLE = 16;
/** Bytes of a view, of a thing and of the rest, as the programs lay them out; and of how many a pair of numbers has the bits to tell. */
const VIEW = 384, THING = 112, WORDS = THING / 4, MATTER = 64, DRAWN = 64, FRONT = 48, LAMP = 64, MOST_THINGS = 2 ** 17, MOST_LAMPS = 576, MOST_PAGES = 2048, MOST_NEAR = 2 ** 15, MOST_LEAVES = 6223;
/** The world as light will meet it once it is told to its end; how many clusters of it a frame tells at the most, if it has time; and for how many frames nothing has to have changed in it, for what changes then to be told at once. */
const NEXT = 'near, next', TOLD_AT_ONCE = 1024, CALM = 16;
// The explicit static GI mode has its own entry points, built only when it is admitted.
const STATIC_GI_PROGRAMS = ['follow_v2', 'back_v2', 'settle_v2'];

const sum = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** The `k`th of the numbers that fill the way from 0 to 1 evenly, by the digits of `k` in a base (Halton 1960). */
function halton(k, base) {
  // Match each f32 rounding boundary of the native host. A one-ulp
  // difference changes which edge seeds the temporal history.
  let share = 1, sum = 0;
  for (; k > 0; k = Math.floor(k / base)) {
    share = Math.fround(share / base);
    sum = Math.fround(sum + Math.fround(share * (k % base)));
  }
  return sum;
}
const jitter = Array.from({length: 16}, (_, k) => [2, 3].map(base => Math.fround(halton(k + 1, base) - 0.5)));
const unit = a => a.map(x => x / Math.hypot(...a));

const TONES = ['none', 'linear', 'reinhard', 'aces', 'neutral', 'agx', 'photograph', 'photograph-hdr'];
/** The `environment` of a scene as `common.wgsl` has it, from the word 68 of a view on: colours are light as it is. */
function tellAir({sky = null, fog = null, exposure = 1, toneMapping = 'none'}, whole, floats) {
  const tone = TONES.indexOf(toneMapping), fail = what => { throw new TypeError('Virtual geometry: there is no ' + what); };
  if (tone < 0) fail(`curve of tones called ${toneMapping}`);
  floats.fill(0, 68);
  whole[70] = tone;
  floats[71] = exposure;
  if (sky?.mode === 'gradient') {
    whole[68] = 1;
    [sky.zenith, sky.horizon, sky.ground ?? sky.horizon].forEach((color, k) => floats.set(color, 72 + 4 * k));
  } else if (sky?.mode === 'procedural') {
    // As `web/src/sky.js` works it out.
    const sun = unit(sky.sunDirection), strength = Math.max(0.1, sky.sunIntensity ?? 1), hazy = 0.434 * 0.2 * (sky.turbidity ?? 2) * 10e-18 * 0.005;
    const below = (1.6110731556870734 - Math.acos(sun[1])) / 1.5;
    whole[68] = 2;
    floats.set([...sun, 1000 * Math.max(0, 1 - Math.exp(-below))], 72);
    floats.set([5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5].map(x => x * strength), 76);
    floats.set([1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14].map(x => x * hazy), 80);
  } else if (sky) fail(`sky of the mode ${sky.mode}`);
  if (fog?.mode === 'linear') {
    whole[69] = 1;
    floats.set([...fog.color, fog.near, fog.far], 84);
  } else if (fog?.mode === 'exp2') {
    whole[69] = 2;
    floats.set([...fog.color, fog.density], 84);
  } else if (fog && fog.mode !== 'none') fail(`fog of the mode ${fog.mode}`);
}

/**
 * What a view is told by: the matrix of who stands at `eye` and looks `at` something, `fov` degrees from top to bottom, on a
 * screen of `width` by `height`. `error` is how many pixels what is drawn may be off by.
 */
export function virtualView({eye, at, up = [0, 1, 0], fov = 50, near = 0.05, error = 1}, width, height) {
  const back = unit([0, 1, 2].map(k => eye[k] - at[k])), right = unit(cross(up, back)), top = cross(back, right);
  const tall = 1 / Math.tan(fov * Math.PI / 360), wide = tall * height / width;
  const rows = [[...right.map(x => x * wide), -sum(right, eye) * wide], [...top.map(x => x * tall), -sum(top, eye) * tall],
    [0, 0, 0, near], [...back.map(x => -x), sum(back, eye)]];
  return {clip: [0, 1, 2, 3].flatMap(c => rows.map(row => Math.fround(row[c]))), eye: eye.map(Math.fround), near,
    focal: tall * height / 2 / error};
}

/**
 * Where the bones of a surface that bends carry what is at rest: twelve numbers for each, as `stand` takes them. `nodes` are the matrices of
 * where its bones are, column after column as a scene has them; `offsets` those that lead from the surface at rest to each bone, as the
 * command that cooked it tells them.
 */
export function carriedBy(nodes, offsets, out = new Float32Array(12 * offsets.length)) {
  offsets.forEach((b, k) => {
    const a = nodes[k];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out[12 * k + 4 * r + c] = a[r] * b[4 * c] + a[4 + r] * b[4 * c + 1] + a[8 + r] * b[4 * c + 2] + a[12 + r] * b[4 * c + 3];
  });
  return out;
}

/**
 * Tells the bones of what stands at `at`, from `to` on: each as the programs have it, in steps of the grid of its surface; and before them
 * where all is that they carry, a ball around it in the world and a box along the axes of the surface, and whether any of them moved.
 */
function bend(f, at, to, bones, {boxes, step}, known, tellBefore) {
  let moved = false, lowX = Infinity, lowY = Infinity, lowZ = Infinity, highX = -Infinity, highY = -Infinity, highZ = -Infinity;
  for (let b = 0; b < bones.length / 12; b++) {
    const own = to + (b + 1) * WORDS, from = 12 * b, box = 6 * b;
    for (let i = 0; i < 12; i++) f[own + i] = i % 4 === 3 ? bones[from + i] / step : bones[from + i];
    if (tellBefore(own, known)) moved = true;
    // Nothing hangs on it.
    if (!(boxes[box + 3] >= 0)) continue;
    const x = boxes[box], y = boxes[box + 1], z = boxes[box + 2], wide = boxes[box + 3], high = boxes[box + 4], deep = boxes[box + 5];
    const middle = i => bones[from + i] * x + bones[from + i + 1] * y + bones[from + i + 2] * z + bones[from + i + 3];
    const half = i => Math.abs(bones[from + i]) * wide + Math.abs(bones[from + i + 1]) * high + Math.abs(bones[from + i + 2]) * deep;
    const a = middle(0), b_ = middle(4), c = middle(8), p = half(0), q = half(4), r = half(8);
    lowX = Math.min(lowX, a - p); highX = Math.max(highX, a + p);
    lowY = Math.min(lowY, b_ - q); highY = Math.max(highY, b_ + q);
    lowZ = Math.min(lowZ, c - r); highZ = Math.max(highZ, c + r);
  }
  const x = (lowX + highX) / 2, y = (lowY + highY) / 2, z = (lowZ + highZ) / 2, wide = (highX - lowX) / 2 + step, high = (highY - lowY) / 2 + step, deep = (highZ - lowZ) / 2 + step;
  const put = i => f[at + i] * x + f[at + i + 1] * y + f[at + i + 2] * z + f[at + i + 3];
  f.set([put(0), put(4), put(8), 1.0001 * Math.hypot(wide, high, deep) * f[at + 25], x, y, z, 0, wide, high, deep, 0], to);
  tellBefore(to, known);
  f[to + 7] = moved ? 1 : 0;
  return moved;
}

/**
 * What a file of clusters says of itself, or a refusal by name: whole, and made for a frame that this edition draws. What its
 * clusters hold is not looked at; a graphics processor reads nothing beyond the buffer that they are in.
 */
export function readClusters(file) {
  const bytes = ArrayBuffer.isView(file) ? file : new Uint8Array(file), fail = why => { throw new TypeError('Clusters: ' + why); };
  if (bytes.byteOffset % 4 || bytes.byteLength % 4 || bytes.byteLength < 4 * HEAD) fail('this is no file of clusters');
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4), numbers = new Float32Array(bytes.buffer, bytes.byteOffset, HEAD);
  if (words[0] !== MAGIC) fail('this is no file of clusters');
  if (words[1] !== EDITION) fail(`it is of edition ${words[1]}, and edition ${EDITION} is read here`);
  const [nodes, many, clusters, count, geometry, long] = words.subarray(2, 8), depth = words[11], bones = words[24];
  if (nodes !== HEAD || clusters !== nodes + NODE * many || geometry !== clusters + CLUSTER * count || words.length !== geometry + long + 6 * bones || bones && words[25] !== geometry + long) fail('it is not as long as it says');
  if (!many || !count || !depth) fail('there is nothing in it');
  if (depth > frame.deepest) fail(`its tree is ${depth} steps deep, and a frame goes down ${frame.deepest}`);
  const real = numbers.subarray(8, 23);
  if (!real.subarray(0, 3).every(Number.isFinite) || !real.subarray(8).every(Number.isFinite) || !(numbers[8] > 0)) fail('its measures are not numbers');
  return {words, triangles: words[13], clusters: count, levels: words[12], depth, bytes: words.byteLength, materials: words[15], closed: words[23] === 1, bones, step: numbers[8],
    // Where what each bone carries is at rest: the middle of a box and half of it, that is less than nothing where a bone carries nothing.
    boxes: new Float32Array(bytes.buffer, bytes.byteOffset + 4 * (geometry + long), 6 * bones),
    center: [...numbers.subarray(16, 19)], radius: numbers[19], half: [...numbers.subarray(20, 23)]};
}

/**
 * Draws surfaces of any number of triangles that were cut into clusters (`crates/clusters`): a view draws the triangles that
 * its pixels can show, whatever the surfaces have. What happens in a frame is told in `frame`, the same for this page and for
 * the native twin; here it is carried out by WebGPU.
 */
export function createVirtualGeometry(device, {surfaces, format, rooms = {}, pictures = null}) {
  // All surfaces in one buffer, after a table that says of each what is asked most often, where its parts begin, and how far its coarsest clusters
  // are off. Each begins where four numbers do: what is read together is read as one.
  const files = surfaces.map(readClusters), table = new Uint32Array(TABLE * files.length), begin = [];
  let words = table.length;
  files.forEach(({words: own}, k) => {
    let rough = 0;
    for (let at = own[4] + 3; at < own[6]; at += CLUSTER) rough = Math.max(rough, own[at] & 0xffff);
    table.set([words + own[2], words + own[4], words + own[6], own[8], own[10], rough, own[23], 0, own[16], own[17], own[18], 0, own[20], own[21], own[22], 0], TABLE * k);
    begin.push(words);
    words += Math.ceil(own.length / 4) * 4;
  });
  // Textures are a third as long where the device reads them in blocks.
  const pressed = device.features?.has('texture-compression-bc') === true, how = pressed ? 'pressed' : 'plain';
  const held = {nodes: 1 << 16, clusters: 1 << 18, visible: 1 << 16, triangles: 1 << 21, pages: 1 << 10, moving: 768, casts: 1 << 17, lamps: 256, near: 0, borne: 1 << 20, leaves: pictures ? pressed ? 1470 : 490 : 0, ...rooms};
  if (!files.some(({bones}) => bones > 0)) held.borne = 0;
  // A word has a bit for each of thirty-two lamps, and a pair of numbers has so many bits to say which lamp it is of.
  held.lamps = Math.ceil(held.lamps / 32) * 32;
  if (held.lamps > MOST_LAMPS) throw new TypeError(`Virtual geometry: there is no room for more than ${MOST_LAMPS} lamps`);
  // They lie in one texture, and no longer one is sure to be had.
  if (held.pages > MOST_PAGES) throw new TypeError(`Virtual geometry: there is no room for more than ${MOST_PAGES} pages of the shadow`);
  const lampPages = held.pages, sunPages = held.sunPages ?? lampPages;
  if (!Number.isInteger(lampPages) || lampPages < 1 || !Number.isInteger(sunPages) || sunPages < 1 || sunPages > lampPages)
    throw new TypeError('Virtual geometry: shadow pages must be positive integers, with sunPages at most pages');
  held.pages = sunPages;
  if (held.near > MOST_NEAR) throw new TypeError(`Virtual geometry: there is no room for more than ${MOST_NEAR} clusters around the eye`);
  if (held.leaves > MOST_LEAVES) throw new TypeError(`Virtual geometry: there is no room for more than ${MOST_LEAVES} pages of pictures`);
  if (pictures && !(held.leaves > 0)) throw new TypeError('Virtual geometry: pictures are told by pages, and `rooms.leaves` has no room for them');
  const usage = GPUBufferUsage, stage = GPUShaderStage;
  const buffer = (label, size, more = 0) => device.createBuffer({label, size: Math.max(16, Math.ceil(size / 4) * 4),
    usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC | more});

  const buffers = {
    view: device.createBuffer({label: 'view', size: VIEW, usage: usage.UNIFORM | usage.COPY_DST}),
    words: buffer('words', 4 * words),
    corners: buffer('corners', 12 * held.triangles, usage.INDEX),
    table: buffer('table', 4 * frame.table.length, usage.UNIFORM),
  };
  for (const [name, {words: long, each, head = 0, if: only, twice}] of Object.entries(frame.buffers)) {
    // The world light meets on its way is held from the first view that asks for light to go on, and not before: until then the least a
    // binding takes, however much room it was given.
    const unlit = each === 'near' || only === 'near';
    for (const own of twice ? [name, NEXT] : [name]) buffers[own] = buffer(own, unlit || each && !held[each] || only && !held[only] ? 0 : 4 * (head + long * (each ? held[each] : 1)));
  }
  // Where each page of a picture hangs, and which are looked at.
  const leaves = pictures?.pictures.reduce((sum, {pages}) => sum + pages.length, 0) ?? 0;
  buffers.leaves = buffer('leaves', 4 * leaves);
  buffers.asked = buffer('asked', 4 * Math.ceil(leaves / 32));
  buffers.laid = buffer('laid', held.leaves ? frame.hang[how].bytes * frame.hang.together : 0);
  device.queue.writeBuffer(buffers.table, 0, new Float32Array(frame.table));
  for (const name of ['near', NEXT]) device.queue.writeBuffer(buffers[name], 0, new Uint32Array([held.near]));
  device.queue.writeBuffer(buffers.words, 0, table);
  files.forEach((file, k) => device.queue.writeBuffer(buffers.words, 4 * begin[k], file.words));

  // The lists, one after the other in one buffer; what counts them, and what each count begins with.
  const first = {};
  for (const [name, bytes] of [['lists', 8], ['drawn', DRAWN]]) {
    let long = 0;
    for (const [own, room] of Object.entries(frame[name])) {
      first[own] = long;
      long += held[room];
    }
    buffers[name] = buffer(name, bytes * long);
  }
  const roomOf = name => frame.lists[name] ?? frame.drawn[name] ?? name;
  const amount = word => typeof word === 'number' ? word : word.first !== undefined ? first[word.first] : held[roomOf(word.room)];
  const begins = [];
  let told = 0;
  for (const [name, slots] of Object.entries(frame.tallies)) {
    buffers[name] = buffer(name, slots.length * frame.apart, usage.INDIRECT);
    begins.push({name, at: told, size: slots.length * frame.apart});
    told += slots.length * frame.apart;
  }
  const beginning = buffer('what counts begin with', told), reading = buffer('counts', told);
  function writeTallies() {
    const start = new Uint32Array(told / 4);
    for (const {name, at} of begins) {
      frame.tallies[name].forEach((slot, k) => start.set(slot.map(amount), (at + k * frame.apart) / 4));
    }
    device.queue.writeBuffer(beginning, 0, start);
  }
  writeTallies();

  const everywhere = stage.COMPUTE | stage.VERTEX | stage.FRAGMENT;
  const common = device.createBindGroupLayout({entries: [
    {binding: 0, visibility: everywhere, buffer: {type: 'uniform'}},
    {binding: 1, visibility: everywhere, buffer: {type: 'read-only-storage'}},
    {binding: 2, visibility: everywhere, buffer: {type: 'read-only-storage'}}]});
  const kinds = {read: {buffer: {type: 'read-only-storage'}}, write: {buffer: {type: 'storage'}}, uniform: {buffer: {type: 'uniform'}},
    depth: {texture: {sampleType: 'depth'}}, numbers: {texture: {sampleType: 'uint'}}, light: {texture: {sampleType: 'float'}}, layers: {texture: {sampleType: 'float', viewDimension: '2d-array'}}, sampler: {sampler: {}}, nearest: {sampler: {type: 'non-filtering'}}, laid: {storageTexture: {access: 'write-only', format: 'r32uint'}}, told: {storageTexture: {access: 'write-only', format: 'rgba32uint'}}, pairs: {storageTexture: {access: 'write-only', format: 'rg32uint'}}, shines: {storageTexture: {access: 'write-only', format: 'rgba16float'}}};
  const formatOf = name => name === 'screen' ? format : frame.textures[name].format, samplers = {smooth: device.createSampler({magFilter: 'linear', minFilter: 'linear'}), nearest: device.createSampler(),
    // Between two levels too.
    levels: device.createSampler({magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear'})};
  // In rows on one layer, or on as many as that takes.
  const sheet = (label, {format, wide, across, of, each, ...own}) => device.createTexture({label, format: own[how] ?? format,
    size: of ? [of, of, Math.max(1, Math.ceil(held[each] / across ** 2))] : [wide * across, wide * Math.ceil(held[each] / across)],
    usage: GPUTextureUsage.TEXTURE_BINDING | (of ? GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC : GPUTextureUsage.STORAGE_BINDING)});
  const sheets = Object.fromEntries(Object.entries(frame.sheets).map(([label, spec]) => [label, sheet(label, spec)]));
  // What this drawing may have of what takes its time in a program wherever that is told of, whether there is any of it or not; and the sorts of
  // pixels that there may be by it, each as the bits of what they have.
  const knows = {PICTURES: held.leaves > 0, BENDS: held.borne > 0};
  const sorts = Array.from({length: 2 ** frame.sorts.of.length}, (_, k) => k).filter(k => frame.sorts.of.every((what, bit) => !(k >> bit & 1) || knows[what]));
  held.sorts = sorts.length > 1 ? sorts.length : 0;
  // What there is no room for is never carried out, and what light goes on by is not made until a view asks for it: room for the
  // world around the eye is not yet a frame that looks through it. Those are made in the frame that first asks, so they are not waited
  // for as the others are.
  const makeProgram = (name, program, waited) => {
    const draws = Array.isArray(program.entry);
    const module = device.createShaderModule({label: name, code: program.modules.map(file => modules[file]).join('\n')});
    const group = device.createBindGroupLayout({label: name, entries: Object.entries(program.binds).map(([binding, kind]) => ({
      binding: Number(binding), visibility: draws ? stage.VERTEX | stage.FRAGMENT : stage.COMPUTE, ...kinds[kind]}))});
    const layout = device.createPipelineLayout({bindGroupLayouts: [common, group]});
    // As it stands, and without what a frame may have nothing of; and never with what this drawing has nothing of. For one sort of pixels alone,
    // with what they have and nothing else, and tile by tile.
    const made = (without = [], sort = null) => {
      const constants = {...Object.fromEntries(Object.entries(knows).map(([what, own]) => [what, own ? 1 : 0])),
        ...sort !== null && {SORTED: 1, ...Object.fromEntries(frame.sorts.of.map((what, bit) => [what, sort >> bit & 1]))}, ...Object.fromEntries(without.map(what => [what, 0]))};
      if (!draws) {
        const compute = {label: name, layout, compute: {module, entryPoint: program.entry, constants}};
        return waited ? device.createComputePipelineAsync(compute) : device.createComputePipeline(compute);
      }
      const render = {label: name, layout,
        vertex: {module, entryPoint: sort === null ? program.entry[0] : program.sorted, constants,
          ...sort !== null && {buffers: [{arrayStride: 4, stepMode: 'instance', attributes: [{format: 'uint32', offset: 0, shaderLocation: 0}]}]}},
        fragment: {module, entryPoint: program.entry[1], constants, targets: program.color.map(name => ({format: formatOf(name)}))},
        primitive: {topology: 'triangle-list', cullMode: program.depth ? 'back' : 'none'},
        ...program.depth && {depthStencil: {format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater'}}};
      return waited ? device.createRenderPipelineAsync(render) : device.createRenderPipeline(render);
    };
    const each = sort => (program.without ?? []).map(without => ({without, pipeline: made(without, sort)}));
    // Of those that light sorted pixels only the one that does for all is made for whoever wants to see what no picture shows.
    const own = program.sorted && held.sorts ? sorts.map(sort => ({sort, fewer: each(sort)})) : null;
    return {group, pipeline: made(), fewer: own ? [] : each(null), sorts: own};
  };
  const programs = Object.fromEntries(Object.entries(frame.programs)
    .filter(([, {room, if: only = how}]) => room !== 'near' && (!room || held[room]) && only === how)
    .map(([name, program]) => [name, makeProgram(name, program, true)]));

  let previousLighting = 0;
  let tile = 1, tiles = [0, 0], blocks = null, size = [0, 0], outer = [0, 0], textures = null, count = 0, last = null, things = 0, groups = null, shared = null, fresh = true;
  // How many passes of a frame are carried out: all, but for who measures what each of them takes.
  let until = Infinity;
  // What stands there as the device has it, whether any of it moves, whether a frame has been drawn of it, and whether it is all another than before.
  let stood = null, moved = false, drawn = false, anew = true;
  // For how many frames nothing has moved.
  let calm = Infinity;
  // Where the bones of each thing that bends are told.
  let bent = [];
  // The world as light meets it on its way from one surface to another: where the eye was when it was last told, how large something looked
  // then, in which frame that was, and how many times it has been told; which part of it comes next, if it is not told to its end; and
  // whether anything in it stands elsewhere since. And which of its two buffers is the one that light meets: the other is told meanwhile.
  let near = null, world = 0;
  let staticGiV2 = null; // explicit opt-in only
  let staticGiDraining=false;
  function requireMutableGi() {
    if (staticGiV2) throw new TypeError('Virtual geometry: static GI scene is sealed');
  }
  const parts = Math.max(1, Math.ceil(held.near / TOLD_AT_ONCE));
  /**
   * What a frame tells of it. It is told anew when anything in it stands elsewhere, when the eye has gone on, and now and then, for it makes
   * the best of its room: a part in each frame, for all at once takes as long as the rest of it. Until then light meets the one before. All at
   * once come the first ones, what is seen from quite another place, and what changes after a time of rest.
   */
  function telling(view) {
    const eye = view.eye.map(Math.fround), focal = Math.fround(view.focal);
    let all = true;
    if (near) {
      const gone = [0, 1, 2].map(k => eye[k] - near.eye[k]).reduce((sum, x) => sum + x * x, 0), calm = count - near.count, far = gone > 64 || view.cut === true;
      const due = near.stale || gone > 1 || calm >= 240 || Math.abs(focal - near.focal) > 0.1 * near.focal;
      all = near.many < 8 || far || near.stale && !near.next && calm >= CALM;
      if (!all && near.next) {
        const part = near.next, ends = part + 1 === parts;
        near.next = ends ? 0 : part + 1;
        return {begins: false, part, all, ends};
      }
      if (!all && !due) return null;
    }
    const ends = all || parts === 1;
    near = {eye, focal, count, many: (near?.many ?? 0) + 1, next: ends ? 0 : 1, stale: false};
    return {begins: true, part: 0, all, ends};
  }
  const uniform = new ArrayBuffer(VIEW), floats = new Float32Array(uniform), whole = new Uint32Array(uniform);

  const release = () => { if (textures) for (const texture of Object.values(textures).flat()) texture.destroy(); };

  const tilesOfSorts = () => size.reduce((many, side) => many * Math.ceil(side / frame.sorts.wide), 1);
  /** In pixels of the screen. Of each side of it, `share` is drawn: the rest is told by the frames before, if a view is steady. */
  const fewer = () => size[0] < outer[0] || size[1] < outer[1];
  function resize(width, height, share = 1) {
    const drawn = [width, height].map(side => Math.min(side, Math.max(1, Math.round(side * share))));
    if (outer[0] === width && outer[1] === height && size[0] === drawn[0] && size[1] === drawn[1]) return;
    requireMutableGi();
    size = drawn;
    outer = [width, height];
    // As many ways are gone whatever is drawn, or nearly: a tile is as large as that makes it, and no smaller than there is room for.
    const side = ways => Math.sqrt(size[0] * size[1] / ways);
    tile = Math.max(1, Math.round(side(frame.ways)), Math.ceil(side(1.3 * frame.ways)));
    tiles = size.map(side => Math.ceil(side / tile));
    blocks = {side: frame.blocks.least, many: size.map(side => Math.ceil(side / frame.blocks.least))};
    while (blocks.many[0] * blocks.many[1] > frame.blocks.most) blocks = {side: 2 * blocks.side, many: size.map(side => Math.ceil(side / (2 * blocks.side)))};
    release();
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
    textures = Object.fromEntries(Object.entries(frame.textures).map(([label, {format, outer: whole, twice, tiles: small, halves, if: only}]) => {
      // Of what there is nothing of, one pixel; and so of what light goes on by, until a view asks for it: full-sized and never
      // written, it would be read as it happened to be made, for shade looks into it whether light goes on or not.
      const lacking = only === 'fewer' && !fewer() || only === 'near' && !lit;
      const made = () => device.createTexture({label, size: lacking ? [1, 1] : whole ? outer : small ? tiles : halves ? size.map(side => Math.ceil(side / 2)) : size, format, usage: small || halves ? usage | GPUTextureUsage.STORAGE_BINDING : usage});
      return [label, twice ? [made(), made()] : [made()]];
    }));
    let boxes = 0;
    for (let k = 1; k <= 10; k++) boxes += Math.ceil(size[0] / 2 ** k) * Math.ceil(size[1] / 2 ** k);
    buffers.pyramid?.destroy();
    buffers.pyramid = buffer('pyramid', 4 * boxes);
    // Which tiles have pixels of each sort.
    buffers.sorted?.destroy();
    buffers.sorted = buffer('sorted', held.sorts ? 4 * 2 ** frame.sorts.of.length * tilesOfSorts() : 0, GPUBufferUsage.VERTEX);
    groups = null;
    fresh = true;
    last = null;
  }

  /**
   * What stands in the world: `{surface, rows, before?, scale, matter, bones?}`, the rows being the first three of a matrix. A thing is
   * known by its place in the list: where it was before is where it stood in the last encoded frame, unless `before` says otherwise. Of a
   * surface that bends `bones` has twelve numbers for each of its bones, the rows of a matrix as well: where that carries what is at rest,
   * along the axes of the surface (`carriedBy` works them out). Without them it stays at rest.
   */
  function stand(list) {
    requireMutableGi();
    if (list.length > MOST_THINGS) throw new TypeError(`Virtual geometry: there is no room for more than ${MOST_THINGS} things`);
    // Behind all things come the bones of each: first what holds for all of them together, and then one by one.
    let many = list.length;
    const heads = list.map(({surface, bones}) => {
      const own = files[surface]?.bones;
      if (!own || !bones) return 0;
      if (bones.length !== 12 * own) throw new TypeError(`Virtual geometry: what surface ${surface} is hangs on ${own} bones, and ${bones.length / 12} are told`);
      many += 1 + own;
      return many - own - 1;
    });
    const data = new ArrayBuffer(THING * Math.max(1, many)), f = new Float32Array(data), u = new Uint32Array(data), before = stood && new Float32Array(stood), kinds = stood && new Uint32Array(stood);
    if (!stood || stood.byteLength !== data.byteLength || list.length !== things) anew = true;
    moved = false;
    let changed = false;
    // A pending declaration still carries the pose of the last encoded frame.
    const previous = drawn ? 0 : 12;
    /** Beside where something is it is told where it was in the last encoded frame, as far as that is known. Whether that is elsewhere. */
    const tellBefore = (at, known, told) => {
      f.set(told ?? (known ? before.subarray(at + previous, at + previous + 12) : f.subarray(at, at + 12)), at + 12);
      let other = false;
      for (let i = 0; i < 12; i++) {
        if (f[at + i] !== f[at + 12 + i]) other = true;
        if (!known || before[at + previous + i] !== f[at + 12 + i]) anew = true;
      }
      return other;
    };
    list.forEach((thing, k) => {
      const at = k * WORDS, head = heads[k], known = !anew && kinds[at + 24] === thing.surface && kinds[at + 27] === head;
      f.set(thing.rows, at);
      u[at + 24] = thing.surface;
      f[at + 25] = thing.scale ?? 1;
      u[at + 26] = thing.matter ?? 0;
      u[at + 27] = head;
      // Unfold stores the material's colour, emission and scaled error even for a stationary thing.
      if (known && (before[at + 25] !== f[at + 25] || kinds[at + 26] !== u[at + 26])) changed = true;
      if (tellBefore(at, known, thing.before)) moved = true;
      if (head && bend(f, at, head * WORDS, thing.bones, files[thing.surface], known, tellBefore)) moved = true;
    });
    if (!buffers.things || buffers.things.size < data.byteLength) {
      buffers.things?.destroy();
      buffers.things = buffer('things', data.byteLength);
      buffers.fronts?.destroy();
      // And behind them what bones carry, of all that is drawn: where the vertices of each cluster begin, and where each of them is and was.
      buffers.fronts = buffer('fronts', FRONT * Math.max(1, many) + (held.borne ? 16 * Math.ceil(buffers.drawn.size / DRAWN / 4) + 32 * held.borne : 0));
      shared = groups = null;
    }
    device.queue.writeBuffer(buffers.things, 0, data);
    if (near && (anew || moved || changed)) near.stale = true;
    stood = data;
    bent = heads.filter(head => head > 0);
    things = list.length;
    drawn = false;
  }
  /** What moved in the last frame has come to rest, unless it is told to move on. */
  function settle() {
    const f = new Float32Array(stood);
    for (let at = 0; at < f.length; at += WORDS) f.copyWithin(at + 12, at, at + 12);
    for (const head of bent) f[head * WORDS + 7] = f[head * WORDS + 19] = 0;
    device.queue.writeBuffer(buffers.things, 0, stood);
    moved = false;
  }

  /**
   * What things are made of: `{baseColor, roughness, metallic, ior, emissive, picture}`, light as it is and not as a screen is told of it. A
   * thing begins at its `matter` in this list, and its surface says which of those that follow each of its parts is made of. With a
   * `picture`, one of `pictures` by its number, that says by how much of each of these there is at a place.
   */
  function make(list) {
    requireMutableGi();
    const data = new Float32Array(MATTER / 4 * Math.max(1, list.length)), whole = new Uint32Array(data.buffer);
    list.forEach(({baseColor = [0.8, 0.8, 0.8], roughness = 1, metallic = 0, ior = 1.5, emissive = [0, 0, 0], picture = null, stone}, k) => {
      data.set([...baseColor, roughness, ...emissive, metallic, ior], k * MATTER / 4);
      if (stone != null) {
        const {size, relief = 0.5, world = false} = stone;
        if (!Number.isFinite(size) || size < 0.001 || size > 1000 || !Number.isFinite(relief) ||
            relief < 0 || relief > 1 || typeof world !== 'boolean') throw new TypeError('Virtual geometry: invalid stone material at ' + k);
        data.set([size, relief, Number(world)], k * MATTER / 4 + 12);
      }
      if (picture === null) return;
      const own = pictures?.pictures[picture];
      if (!own) throw new TypeError(`Virtual geometry: there are ${pictures?.pictures.length ?? 0} pictures, and none of number ${picture}`);
      whole.set(toldOf(own), k * MATTER / 4 + 9);
    });
    if (!buffers.matters || buffers.matters.size < data.byteLength) {
      buffers.matters?.destroy();
      buffers.matters = buffer('matters', data.byteLength);
      groups = null;
    }
    device.queue.writeBuffer(buffers.matters, 0, data);
    near = null;
  }
  make([{}]);

  // The atlas is the only allocation proportional to the number of pages.
  // Retire both copies before allocating replacements. The page owners,
  // lamp lookups and adaptive bias all refer to the old atlas.
  function resizeAtlas(pages) {
    if (pages === held.pages) return;
    groups = null;
    buffers.atlas.destroy();
    sheets.shadows.destroy();
    held.pages = pages;
    buffers.atlas = buffer('atlas', 4 * frame.buffers.atlas.words * pages);
    sheets.shadows = sheet('shadows', frame.sheets.shadows);
    const clear = device.createCommandEncoder();
    for (const name of ['book', 'pages', 'lamps']) clear.clearBuffer(buffers[name]);
    device.queue.submit([clear.finish()]);
    writeTallies();
    fresh = true;
  }

  // The lamps as they were told, as the device has them, and as the last frame had them.
  let lamps = 0, shining = new ArrayBuffer(0), seen = new ArrayBuffer(0), turned = false;
  /**
   * What shines besides the sun, named as in a scene: `{position, color, intensity, distance, decay, castsShadow}` is a point, and one
   * with a `direction` a cone, with its `angle` and its `penumbra`. `radius` is half as wide as what shines: the edges of its shadow
   * are as soft. A lamp is known by its place in the list.
   */
  function shine(list) {
    requireMutableGi();
    if (list.length > held.lamps) throw new TypeError(`Virtual geometry: there is room for ${held.lamps} lamps, and not for ${list.length}`);
    const data = new ArrayBuffer(LAMP * list.length), old = new Float32Array(seen), flags = new Uint32Array(seen);
    turned = false;
    list.forEach(({position, color = [1, 1, 1], intensity = 1, distance = 0, decay = 2, direction, angle = 45, penumbra = 0, radius = 0, castsShadow = false}, k) => {
      const f = new Float32Array(data, k * LAMP, LAMP / 4), u = new Uint32Array(data, k * LAMP, LAMP / 4), at = k * LAMP / 4, turn = Math.PI / 180;
      f.set([...position, distance || 1e18, ...color.map(x => x * intensity), decay], 0);
      f.set(direction ? [...unit(direction), Math.cos(angle * turn), Math.cos(angle * (1 - penumbra) * turn)] : [0, 0, 0, -2, -2], 8);
      f[13] = radius;
      // Its shadow is another if it stands elsewhere, reaches as far as it did not, or casts one only now.
      const same = at < old.length && [0, 1, 2, 3].every(i => f[i] === old[at + i]) && !!(flags[at + 14] & 1) === castsShadow;
      u[14] = (castsShadow ? 1 : 0) | (same ? 0 : 2);
      if (!same) turned = true;
    });
    resizeAtlas(list.length ? lampPages : sunPages);
    lamps = list.length;
    shining = data;
    device.queue.writeBuffer(buffers.lamps, 0, new Uint32Array([held.lamps, lamps]));
    if (lamps) device.queue.writeBuffer(buffers.lamps, 64, data);
  }
  shine([]);

  // Of what there is twice, a frame draws on one and looks at the other.
  const textureOf = (name, turn) => textures[name][textures[name].length > 1 ? turn : 0];
  const bound = (name, binds, turn, own) => programs[name] && device.createBindGroup({label: name, layout: programs[name].group,
    entries: Object.entries(binds).map(([binding, what]) => ({binding: Number(binding), resource: what.sampler ? samplers[what.sampler] : what.sheet ? sheets[what.sheet].createView(frame.sheets[what.sheet].of ? {dimension: '2d-array'} : {}) : what.texture
      ? textureOf(what.texture, what.before ? 1 - turn : turn).createView()
      // The two change places each time that the one that is told is whole.
      : {buffer: buffers[what.buffer === 'near' && (what.next === true) === (own === world) ? NEXT : what.buffer], offset: what.offset ?? 0, ...what.size && {size: what.size}}}))});

  let gallery = null;
  // Whether light has been asked to go on: until then the world it meets has neither programs nor buffers.
  let lit = false;
  function light() {
    if (lit) return;
    lit = true;
    for (const [name, {words: long, each, head = 0, if: only, twice}] of Object.entries(frame.buffers)) {
      if (each !== 'near' && only !== 'near') continue;
      for (const own of twice ? [name, NEXT] : [name]) {
        buffers[own].destroy();
        buffers[own] = buffer(own, 4 * (head + long * (each ? held[each] : 1)));
      }
    }
    for (const name of ['near', NEXT]) device.queue.writeBuffer(buffers[name], 0, new Uint32Array([held.near]));
    for (const [name, program] of Object.entries(frame.programs)) {
      if (program.room === 'near' && !STATIC_GI_PROGRAMS.includes(name)) programs[name] = makeProgram(name, program, false);
    }
    // What was one pixel for want of a view that asks is now as large as the screen has it.
    if (textures) {
      const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.STORAGE_BINDING;
      for (const [label, {format, twice, if: only}] of Object.entries(frame.textures)) {
        if (only !== 'near') continue;
        for (const own of textures[label]) own.destroy();
        const made = () => device.createTexture({label, size: size.map(side => Math.ceil(side / 2)), format, usage});
        textures[label] = twice ? [made(), made()] : [made()];
      }
    }
    groups = null;
  }
  async function ready() {
    for (const own of Object.values(programs)) for (const one of [own, ...own.fewer, ...(own.sorts ?? []).flatMap(({fewer}) => fewer)]) one.pipeline = await one.pipeline;
    if (pictures) gallery ??= createGallery(device, {hang: frame.hang, how: frame.hang[how], squares: held.leaves, source: pictures,
      wall: {open: programs.open, lay: programs[frame.hang[how].program], laid: buffers.laid, sheets, leaves: buffers.leaves, asked: buffers.asked}});
  }

  function staticGiKey(view) {
    const value = new Float32Array(96), bits = new Uint32Array(value.buffer);
    value.set(view.clip,0); value.set(view.eye,32); value[35]=view.focal; value[38]=view.near;
    value.set(view.sun,44); value.set(view.sunlight,48); value.set(view.above,52);
    value.set(view.below,56); value.set(view.behind ?? view.above,60);
    tellAir(view.environment ?? {toneMapping:'photograph'},bits,value);
    bits[40] = (view.fast !== false ? 1:0) | (view.fine !== false ? 2:0) |
      (view.cut===true ? 8:0) | (view.shadow===false ? 16:0) |
      (view.steady===true ? 32:0) | (view.bounced===true ? 128:0) |
      (view.whole===true ? 256:0) | (view.reflections===true ? 512:0);
    bits[41]=view.show ?? 0;bits[42]=Number(view.before!=null);
    return Array.from(bits);
  }
  /** Explicit static WHOLE reference. Warm up first, then seal source.
   * sceneReceipt is the caller's exact canonical SHA-256 scene receipt as 8 u32.
   * Raw buffers must not be externally mutated while sealed.
   */
  function enableStaticGiV2(view,sceneReceipt) {
    if(staticGiV2) throw new TypeError('Virtual geometry: static GI already started');
    if(!Array.isArray(sceneReceipt)&&!(sceneReceipt instanceof Uint32Array))
      throw new TypeError('Virtual geometry: static GI requires scene receipt');
    if(sceneReceipt.length!==8||Array.from(sceneReceipt).some(x=>!Number.isInteger(x)||x<0||x>0xffffffff)||
      Array.from(sceneReceipt).every(x=>x===0))
      throw new TypeError('Virtual geometry: invalid static GI scene receipt');
    if(view.whole!==true||view.bounced!==true||view.reflections===true||view.steady===true||
      view.cut===true||view.before!=null||(view.show??0)!==0)
      throw new TypeError('Virtual geometry: static GI requires WHOLE, bounced, fixed camera, no reflections/debug');
    const picturesReady=gallery?.told();
    if(until<frame.passes.length||fresh||moved||turned||calm<frame.rest+2||fewer()||
      !near||near.many<8||near.next||near.stale||
      near.eye.some((x,i)=>x!==Math.fround(view.eye[i]))||near.focal!==Math.fround(view.focal)||
      (picturesReady&&(picturesReady.waiting||picturesReady.lacking))||(gallery?.lost?.length??0))
      throw new TypeError('Virtual geometry: static GI warmup incomplete');
    if(!Number.isInteger(count)||count>=0xffffffff)
      throw new TypeError('Virtual geometry: static GI epoch exhausted');
    const abi=frame.staticGiV2, bytes=4*abi.words;
    if(abi.version!==2||buffers.glow.size!==4*abi.headerAt||
      bytes>device.limits.maxBufferSize||bytes>device.limits.maxStorageBufferBindingSize)
      throw new TypeError('Virtual geometry: static GI buffer ABI or device limit');
    // Prepare all optional pipelines before publishing any change to the live drawing.
    // The existing synchronous WebGPU API can throw here; legacy drawing remains valid.
    const key=staticGiKey(view);
    const optional=Object.fromEntries(STATIC_GI_PROGRAMS.map(name=>[name,makeProgram(name,frame.programs[name],false)]));
    // WebGPU newly allocated buffer is zero initialized; no old cache is admitted.
    const next=buffer('glow static GI v2',bytes);
    const header=new Uint32Array([0x444c4947,abi.version,abi.slotWords,abi.tiles,count+1,0,0,0,...sceneReceipt]);
    try {
      device.queue.writeBuffer(next,4*abi.headerAt,header);
    } catch (error) {
      next.destroy();
      throw error;
    }
    Object.assign(programs,optional);
    buffers.glow.destroy();buffers.glow=next;groups=null;
    staticGiV2=key;
  }

  /** Writes a frame of `view` into `encoder`, that ends on `screen`. `times` are where the passes write when they began and ended. */
  function drainStaticGiV2() {
    if(!staticGiV2) throw new TypeError('Virtual geometry: static GI is not active');
    staticGiDraining=true;
  }
  function draw(encoder, view, screen, times = null) {
    const giV2=staticGiV2!==null;
    if(giV2&&(count>=0xffffffff||staticGiKey(view).some((x,i)=>x!==staticGiV2[i])))
      throw new TypeError('Virtual geometry: static GI view/epoch changed');
    if (view.bounced === true && !held.near) throw new TypeError('Virtual geometry: light goes on through the world around the eye, and `rooms.near` has no room for it');
    if (view.bounced === true) light();
    // Within a pixel, another place each time: as far as numbers of two and three go around it before they come back.
    const still = view.steady !== true, turn = count % 2, aside = still ? [0, 0] : jitter[count % jitter.length];
    const own = {clip: Float32Array.from(view.clip), aside}, before = view.before ? {clip: view.before, aside: [0, 0]} : last ?? own;
    const dx = Math.fround(2 * aside[0] / size[0]), dy = Math.fround(2 * aside[1] / size[1]);
    for (let c = 0; c < 4; c++) {
      own.clip[4 * c] += Math.fround(dx * own.clip[4 * c + 3]);
      own.clip[4 * c + 1] -= Math.fround(dy * own.clip[4 * c + 3]);
    }
    floats.set(own.clip, 0);
    floats.set(before.clip, 16);
    floats.set([...aside, ...before.aside], 64);
    last = own;
    count++;
    floats.set(view.eye, 32);
    floats[35] = view.focal;
    whole.set(size, 36);
    floats[38] = view.near;
    whole[39] = things;
    // A previous colour is usable only under the same lighting mode.
    const lighting = view.bounced === true ? (view.reflections === true ? 2 : 1) : 0;
    whole[40] = (view.fast !== false && !fresh ? 1 : 0) | (view.fine !== false ? 2 : 0) | (anew ? 8 : 0) | (view.shadow === false ? 16 : 0) | (still ? 0 : 32) | (view.cut !== true && !fresh && lighting === previousLighting ? 64 : 0) | (view.bounced === true ? 128 : 0) | (view.whole === true ? 256 : 0) | (view.bounced === true && view.reflections === true ? 512 : 0) | (giV2 ? frame.staticGiV2.flag : 0) | (staticGiDraining ? frame.staticGiV2.drainFlag : 0);
    whole[41] = view.show ?? 0;
    whole.set(outer, 42);
    floats.set(view.sun, 44);
    floats.set(view.sunlight, 48);
    floats.set(view.above, 52);
    floats.set(view.below, 56);
    floats.set(view.behind ?? view.above, 60);
    // Whoever says nothing gets a photograph.
    tellAir(view.environment ?? {toneMapping: 'photograph'}, whole, floats);
    floats[89] = gallery?.finer ?? 1;
    const told = view.bounced === true && !giV2 ? telling(view) : null;
    floats.set([parts, told?.part ?? 0], 90);
    whole.set([...tiles, tile, count], 92);
    device.queue.writeBuffer(buffers.view, 0, uniform);
    // A frame that is not carried out whole (see `only`) leaves what the next one has to know as it was: its shadows have seen nothing move.
    const full = until >= frame.passes.length;
    if (moved && drawn) settle();
    // What moves or did of late has its shadow apart from that of what stands: in one frame more, to see that nothing does.
    calm = moved ? 0 : calm + Number(full);
    const restless = calm < frame.rest + 2;
    if (restless && buffers.aside.size < 1 << 16) {
      const {words: long, head} = frame.buffers.aside;
      buffers.aside.destroy();
      buffers.aside = buffer('aside', 4 * (head + long * held.moving));
      groups = null;
    }
    if (full && seen !== shining) seen = shining;
    else if (full && turned) {
      // Those that stood elsewhere in the last frame stand still now.
      const flags = new Uint32Array(shining);
      for (let at = 14; at < flags.length; at += LAMP / 4) flags[at] &= ~2;
      device.queue.writeBuffer(buffers.lamps, 64, shining);
      turned = false;
    }
    if (full) {
      previousLighting = lighting;
      fresh = anew = false;
    }
    drawn = full;
    shared ??= device.createBindGroup({layout: common, entries: ['view', 'words', 'things'].map((name, binding) => ({
      binding, resource: {buffer: buffers[name]}}))});
    groups ??= [0, 1, 2, 3].map(k => frame.passes.map(pass => pass.compute ? pass.compute.map(step => bound(step.program, step.binds, k % 2, k >> 1))
      : bound(pass.render.program, pass.render.binds, k % 2, k >> 1)));
    if(!giV2) gallery?.hang(encoder, shared, count);
    // What pixels find out about the lamps they tell by blocks: as small ones as there is room for.
    if (lamps) device.queue.writeBuffer(buffers.lamps, 8, new Uint32Array([blocks.side, blocks.many[0]]));
    // The shadow of each lamp is looked for at each pixel where no frame came before that knew of what this one shows: later ones look for one of
    // them.
    const byEach = (whole[40] & 368) !== 96;
    const when = {lamps: lamps > 0, every: byEach, some: !byEach, each: lamps > 0 && byEach, one: lamps > 0 && !byEach, restless, all: !fewer(), fewer: fewer(), bounced: view.bounced === true, gi_v2: view.bounced === true && giV2, gi_legacy: view.bounced === true && !giV2, mirrored: view.bounced === true && view.reflections === true, photographed: whole[70] === 6 || whole[70] === 7, near: told?.begins === true, unfold: told !== null, dressed: gallery !== null, tried: lamps > 0 && view.steady === true, sorted: held.sorts > 0 && !(whole[41] > 0)};
    // Of a program that was also made without what this frame has nothing of, that one.
    const has = {LAMPS: lamps > 0, EACH: byEach, SHOWS: whole[41] > 0};
    const without = list => list.find(({without}) => !without.some(what => has[what]))?.pipeline, pipelineOf = name => without(programs[name].fewer) ?? programs[name].pipeline;
    const asked = only => !only || when[only], stays = name => Object.entries(frame.seldom).some(([only, names]) => !when[only] && names.includes(name));
    for (const {name, at, size: bytes} of begins) if (!stays(name)) encoder.copyBufferToBuffer(beginning, at, buffers[name], 0, bytes);
    // How much coarser the world has to be for its room is learnt from one to the next.
    if (told?.begins) encoder.copyBufferToBuffer(buffers.near, 0, buffers[NEXT], 0, 64);
    frame.passes.slice(0, until).forEach((pass, k) => {
      if (!asked(pass.if)) return;
      const own = groups[turn + 2 * world][k];
      const timestampWrites = times?.(pass.name) ?? undefined;
      if (pass.compute) {
        const compute = encoder.beginComputePass({label: pass.name, timestampWrites});
        compute.setBindGroup(0, shared);
        let last = null;
        pass.compute.forEach((step, i) => {
          if (!asked(step.if) || !lamps && [step.times, step.high].includes('lamps')) return;
          if (last !== step.program) compute.setPipeline(pipelineOf(step.program));
          last = step.program;
          compute.setBindGroup(1, own[i]);
          if (step.indirect) compute.dispatchWorkgroupsIndirect(buffers[step.indirect.buffer], step.indirect.offset);
          else if (step.groups) compute.dispatchWorkgroups(...step.groups);
          else if (step.times === 'lumps') compute.dispatchWorkgroups(Math.ceil(held.near / parts), 1, told.all ? parts : 1);
          else if (step.times === 'tiles') compute.dispatchWorkgroups(...tiles.map((many, k) => Math.ceil(many / (step.by[k] ?? step.by))), step.deep ?? 1);
          else if (step.times === 'pixels') compute.dispatchWorkgroups(...size.map((many, k) => Math.ceil(many / (step.by[k] ?? step.by))));
          else if (step.times === 'blocks') compute.dispatchWorkgroups(...blocks.many);
          else if (step.times === 'lamps') compute.dispatchWorkgroups(Math.ceil(lamps * step.each / step.by));
          else compute.dispatchWorkgroups(Math.ceil(things / step.by), step.high === 'lamps' ? lamps : step.high ?? 1);
        });
        compute.end();
        if (pass.name === 'near, unfold' && told.ends) {
          // From here on light meets this one.
          world = 1 - world;
          [buffers.near, buffers[NEXT]] = [buffers[NEXT], buffers.near];
        }
      } else {
        const {program, indirect, indices, corners, color, depth, load, sorted} = pass.render;
        const render = encoder.beginRenderPass({label: pass.name, timestampWrites,
          colorAttachments: color.map(name => ({view: name === 'screen' ? screen : textureOf(name, turn).createView(), loadOp: load ? 'load' : 'clear',
            clearValue: name === 'seen' ? [0xffffffff, 0, 0, 0] : [0, 0, 0, 1], storeOp: 'store'})),
          ...depth && {depthStencilAttachment: {view: textureOf(depth, turn).createView(), depthClearValue: 0,
            depthLoadOp: load ? 'load' : 'clear', depthStoreOp: 'store'}}});
        render.setBindGroup(0, shared);
        render.setBindGroup(1, own);
        if (sorted && when.sorted) {
          // Each sort of pixels by a program of its own, in those tiles that have some of it.
          const long = 4 * tilesOfSorts();
          for (const {sort, fewer} of programs[program].sorts) {
            render.setPipeline(without(fewer));
            render.setVertexBuffer(0, buffers[sorted.tiles], sort * long, long);
            render.drawIndirect(buffers[sorted.counts], sort * frame.apart);
          }
          render.end();
          return;
        }
        render.setPipeline(pipelineOf(program));
        if (indirect) {
          render.setIndexBuffer(buffers[indices.buffer], 'uint32');
          render.drawIndexedIndirect(buffers[indirect.buffer], indirect.offset);
        } else render.draw(corners);
        render.end();
      }
    });
    for (const {name, at, size: bytes} of begins) encoder.copyBufferToBuffer(buffers[name], 0, reading, at, bytes);
    if(!giV2) gallery?.look(encoder, count);
  }

  /** What the last frame counted: how many of each there were, and which of `rooms` was too small. */
  async function tell() {
    const copy = device.createBuffer({size: told, usage: usage.MAP_READ | usage.COPY_DST});
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(reading, 0, copy, 0, told);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const read = new Uint32Array(copy.getMappedRange()).slice();
    copy.destroy();
    const slot = (name, k) => {
      const {at} = begins.find(own => own.name === name), from = (at + k * frame.apart) / 4;
      return read.subarray(from, from + 8);
    };
    const sum = (name, at) => frame.tallies[name].reduce((all, _, k) => all + slot(name, k)[at], 0);
    const short = new Set();
    for (const [name, slots] of Object.entries(frame.tallies)) if (name !== 'never') slots.forEach((begins, k) => {
      const own = slot(name, k), [many, room] = name === 'drawing' ? [5, 6] : [3, 5];
      if (own[many] > own[room]) short.add(roomOf(begins[room].room));
    });
    if (gallery?.crowded) short.add('leaves');
    return {nodes: sum('even', 3) + sum('odd', 3), clusters: sum('clusters', 3) + sum('later clusters', 3),
      late: {nodes: sum('later nodes', 3), clusters: sum('later clusters', 3)},
      visible: [slot('chosen', 0)[3], slot('chosen', 1)[3]], triangles: [slot('drawing', 0)[0] / 3, slot('drawing', 1)[0] / 3],
      shadow: {pages: Math.min(sum('fresh pages', 3), held.pages) + slot('parted pages', 0)[1], clusters: sum('casting', 3), waiting: sum('fresh pages', 7), coarser: {sun: (slot('fresh pages', 0)[6] & 0xffff) / 256, lamps: (slot('fresh pages', 0)[6] >>> 16) / 256}}, near: sum('lumps', 3),
      pictures: gallery?.told() ?? {hanging: 0, waiting: 0, lacking: 0, coarser: 1}, short: [...short].sort()};
  }

  return {ready, resize, make, stand, shine, draw, tell, enableStaticGiV2, drainStaticGiV2, buffers, get lost() { return gallery?.lost ?? []; }, first, passes: frame.passes.map(pass => pass.name), only(many = Infinity) { requireMutableGi(); until = many; near = null; }, get textures() { return textures && Object.fromEntries(Object.entries(textures).map(([name, own]) => [name, own[0]])); },
    dispose() {
      gallery?.dispose();
      for (const own of [...Object.values(buffers), ...Object.values(sheets), beginning, reading]) own?.destroy();
      release();
    }};
}
