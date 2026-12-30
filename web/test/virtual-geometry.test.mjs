import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Matrix4, PerspectiveCamera, Quaternion, Vector3} from 'three';
import {carriedBy, createVirtualGeometry, openPictures, readClusters, shelfOf, virtualView} from '../src/virtual-geometry.js';
import {createGallery, isWhole, toldOf} from '../src/virtual-geometry-pictures.js';
import {frame, modules} from '../src/virtual-geometry-program.js';
import {written} from '../scripts/virtual-geometry-frame.mjs';

/** The smallest file: a node, a cluster and a word of geometry, by the numbers of docs/virtual-geometry.md. */
function file(change = () => {}) {
  const words = new Uint32Array(32 + 96 + 20 + 1), numbers = new Float32Array(words.buffer);
  words.set([0x53554c43, 3, 32, 1, 128, 1, 148, 1], 0);
  numbers.set([1 / 64, 0, 0], 8);
  words.set([1, 1, 1, 1, 1], 11);
  numbers.set([1, 2, 3, 4, 1, 2, 3], 16);
  change(words, numbers);
  return words;
}

test('what happens in a frame is written once, and a page has the very programs that Rust has', () => {
  for (const [path, own] of written) assert.equal(readFileSync(path, 'utf8'), own, path + ' is not what scripts/virtual-geometry-frame.mjs writes');
  for (const [name, text] of Object.entries(modules)) assert.equal(text, readFileSync(new URL('../../crates/clusters/gpu/' + name, import.meta.url), 'utf8'), name);
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../crates/clusters/gpu/frame.json', import.meta.url), 'utf8')), frame);
  // Each buffer that a step is given is one that the frame knows of, and each count is one of its own.
  const known = new Set(['lists', 'drawn', 'corners', 'fronts', 'matters', 'pyramid', 'table', 'leaves', 'asked', 'laid', 'sorted', ...Object.keys(frame.buffers), ...Object.keys(frame.tallies)]);
  const steps = frame.passes.flatMap(pass => pass.compute ?? [pass.render]);
  for (const {program, binds, indirect} of steps) {
    assert.deepEqual(Object.keys(binds), Object.keys(frame.programs[program].binds), program);
    for (const own of [...Object.values(binds), ...indirect ? [indirect] : []]) if (own.buffer) assert.ok(known.has(own.buffer), `${program}: ${own.buffer}`);
    // None is written while it is read as something else.
    const [read, write] = ['read', 'write'].map(kind => Object.entries(frame.programs[program].binds).filter(([, own]) => own === kind).map(([at]) => binds[at]));
    for (const own of write) assert.ok(![...read, ...indirect ? [indirect] : []].some(other => other.buffer === own.buffer), `${program}: ${own.buffer} is read and written`);
  }
});

test('a view shows what a camera of Three shows, and more finely what is nearer', () => {
  for (const [eye, at, fov, width, height] of [[[3, 4, 5], [0, 1, 0], 50, 1280, 720], [[-20, 0.5, 2], [7, 3, -9], 75, 390, 844], [[0, 30, 1], [0, 0, 0], 20, 1000, 1000]]) {
    const view = virtualView({eye, at, fov, near: 0.1}, width, height), camera = new PerspectiveCamera(fov, width / height, 0.1, 1000);
    camera.position.set(...eye);
    camera.lookAt(...at);
    camera.updateMatrixWorld();
    for (let k = 0; k < 40; k++) {
      const p = [Math.sin(k * 1.7) * 6, Math.cos(k * 2.9) * 4, Math.sin(k * 0.6 + 2) * 6], c = view.clip;
      const [x, y, z, w] = [0, 1, 2, 3].map(row => c[row] * p[0] + c[4 + row] * p[1] + c[8 + row] * p[2] + c[12 + row]), there = new Vector3(...p).project(camera);
      const ahead = -new Vector3(...p).applyMatrix4(camera.matrixWorldInverse).z;
      if (ahead > 0.5) assert.ok(Math.abs(x / w - there.x) < 2e-5 && Math.abs(y / w - there.y) < 2e-5, `${p}: ${x / w}, ${y / w} for ${there.x}, ${there.y}`);
      assert.ok(Math.abs(w - ahead) < 1e-4 && Math.abs(z - 0.1) < 1e-7, 'how far ahead it is, and what is behind that');
    }
    // One metre at one metre is as many pixels as `focal` says, and at half the error twice as many.
    assert.ok(Math.abs(view.focal - height / 2 / Math.tan(fov * Math.PI / 360)) < 1e-6);
    assert.ok(Math.abs(virtualView({eye, at, fov, error: 0.5}, width, height).focal - 2 * view.focal) < 1e-6);
  }
});

test('a file that is none, is cut short or is of another edition is refused by its name', () => {
  const told = readClusters(file().buffer);
  assert.deepEqual({...told, words: null}, {words: null, triangles: 1, clusters: 1, levels: 1, depth: 1, bytes: 596, materials: 1, closed: false, center: [1, 2, 3], radius: 4, half: [1, 2, 3],
    bones: 0, boxes: new Float32Array(0), step: 1 / 64});
  assert.equal(readClusters(new Uint8Array(file().buffer)).clusters, 1);
  for (const [why, broken] of [
    [/no file of clusters/, new ArrayBuffer(16)], [/no file of clusters/, new Uint8Array(581)], [/no file of clusters/, file(w => { w[0] = 0x46546c67; })],
    [/edition 7, and edition 3 is read/, file(w => { w[1] = 7; })], [/not as long as it says/, file(w => { w[24] = 1; w[25] = w.length; })], [/not as long as it says/, file().subarray(0, 140)], [/not as long as it says/, file(w => { w[5] = 2; })],
    [/not as long as it says/, file(w => { w[6] = 100; })], [/nothing in it/, file(w => { w[11] = 0; })], [/40 steps deep/, file(w => { w[11] = 40; })],
    [/not numbers/, file((w, n) => { n[8] = 0; })], [/not numbers/, file((w, n) => { n[19] = NaN; })], [/not numbers/, file((w, n) => { n[21] = Infinity; })],
  ]) {
    assert.throws(() => readClusters(broken), error => error instanceof TypeError && why.test(error.message), String(why));
    // And before any of the device is touched.
    if (ArrayBuffer.isView(broken) && broken instanceof Uint32Array) assert.throws(() => createVirtualGeometry({}, {surfaces: [file(), broken], format: 'rgba8unorm'}), why);
  }
});

test('more room than there can be is refused before any of the device is touched', () => {
  for (const [rooms, why] of [[{lamps: 577}, /more than 576 lamps/], [{pages: 2049}, /more than 2048 pages/], [{near: 32769}, /more than 32768 clusters around the eye/], [{leaves: 6224}, /more than 6223 pages of pictures/]]) {
    assert.throws(() => createVirtualGeometry({}, {surfaces: [file()], format: 'rgba8unorm', rooms}), error => error instanceof TypeError && why.test(error.message), String(why));
  }
  for (const rooms of [{sunPages: 0}, {sunPages: 3.5}, {pages: 0}, {sunPages: 1025}, {pages: 128, sunPages: 129}]) {
    assert.throws(() => createVirtualGeometry({}, {surfaces: [file()], format: 'rgba8unorm', rooms}), /sunPages at most pages/);
  }
});

const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, INDEX: 16, INDIRECT: 256, UNIFORM: 64, MAP_READ: 1}, GPUShaderStage: {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4},
  GPUTextureUsage: {RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4, COPY_SRC: 1, STORAGE_BINDING: 8}};

test('stone leaves the picture slots of each 64-byte material intact in both hosts', async () => {
  const before = Object.keys(names).map(name => [name, globalThis[name]]);
  Object.assign(globalThis, names);
  try {
    let upload;
    const resource = spec => ({...spec, destroy() {}});
    const device = {
      queue: {writeBuffer({label}, _, data) { if (label === 'matters') upload = data.slice(); }},
      createBuffer: resource, createTexture: resource, createSampler: () => ({}), createShaderModule: () => ({}), createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}), createBindGroup: own => own, createRenderPipelineAsync: async () => ({}), createComputePipelineAsync: async () => ({}),
    };
    const pictures = await openPictures(album());
    const drawing = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', pictures});
    await drawing.ready();
    const plain = upload;
    drawing.make([{stone: null}, {stone: {size: 0.001}}, {stone: {size: 1000, relief: 0, world: true}}]);
    assert.equal(upload.byteLength, 3 * 64);
    assert.deepEqual(upload.slice(0, 16), plain);
    for (const k of [1, 2]) assert.deepEqual(upload.slice(k * 16, k * 16 + 12), plain.slice(0, 12));
    assert.deepEqual(Array.from(upload.slice(28, 32)), [Math.fround(0.001), 0.5, 0, 0]);
    assert.deepEqual(Array.from(upload.slice(44)), [1000, 0, 1, 0]);
    drawing.make([{picture: 0}, {picture: 1, stone: {size: 0.25, relief: 0.75}}]);
    const words = new Uint32Array(upload.buffer);
    for (const k of [0, 1]) assert.deepEqual(Array.from(words.slice(k * 16 + 9, k * 16 + 12)), toldOf(pictures.pictures[k]));
    assert.deepEqual(Array.from(upload.slice(28, 32)), [0.25, 0.75, 0, 0]);
    const valid = upload;
    for (const stone of [{}, {size: 0}, {size: 1001}, {size: NaN}, {size: '1'}, {size: 0.1, relief: -0.1},
      {size: 0.1, relief: 1.01}, {size: 0.1, relief: null}, {size: 0.1, world: 1}]) {
      assert.throws(() => drawing.make([{}, {stone}]), /invalid stone material at 1/);
      assert.equal(upload, valid, 'leave the previous material array intact on error');
    }
    drawing.dispose();
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

test('switching sun and lamp budgets retires both atlas copies, page owners and lookups without reloading geometry', async () => {
  const before = Object.keys(names).map(name => [name, globalThis[name]]);
  Object.assign(globalThis, names);
  try {
    const live = new Map(), cleared = [];
    let pairs = 0, room, flags;
    function resource(spec) {
      const {label} = spec, shadow = label === 'atlas' || label === 'shadows';
      const own = {...spec, createView: () => own, destroy() { if (shadow) live.delete(label); }};
      if (shadow) {
        if (label === 'atlas') { assert.equal(live.size, 0); pairs++; }
        live.set(label, own);
      }
      return own;
    }
    const device = {
      queue: {submit() {}, writeBuffer(buffer, _, data) {
        if (buffer.label === 'what counts begin with') buffer.data = data;
        if (buffer.label === 'view') flags = new Uint32Array(data)[40];
      }},
      createCommandEncoder: () => ({clearBuffer({label}) { cleared.push(label); }, finish() {}}),
      createBuffer: resource, createTexture: resource, createSampler: () => ({}), createShaderModule: () => ({}), createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}), createBindGroup: own => own, createRenderPipelineAsync: async () => ({}), createComputePipelineAsync: async () => ({}),
    };
    const pass = () => ({setPipeline() {}, setIndexBuffer() {}, dispatchWorkgroupsIndirect() {}, dispatchWorkgroups() {}, drawIndexedIndirect() {}, draw() {}, end() {},
      setBindGroup(_, group) {
        for (const {resource} of group.entries) {
          const own = resource.buffer ?? resource;
          if (live.has(own.label)) assert.equal(own, live.get(own.label), 'stale shadow binding');
        }
      }});
    const encoder = {beginRenderPass: pass, beginComputePass: pass, copyBufferToBuffer(from, offset, to) {
      if (to.label === 'fresh pages') room = from.data[offset / 4 + 5];
    }};
    const view = {sun: [0, 1, 0, 0], sunlight: [1, 1, 1, 0], above: [1, 1, 1, 0], below: [1, 1, 1, 0], ...virtualView({eye: [0, 1, 5], at: [0, 0, 0]}, 64, 64), steady: true};
    for (const rooms of [{pages: 2048, sunPages: 1024}, {}, {pages: 65, sunPages: 33}]) {
      const drawing = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', rooms});
      const words = drawing.buffers.words;
      await drawing.ready();
      drawing.stand([]);
      drawing.resize(64, 64);
      let previous = 0;
      for (const lit of [false, true, true, false, false, true]) {
        const pages = (!lit && rooms.sunPages) || rooms.pages || 1024, priorPairs = pairs;
        const changed = !!previous && previous !== pages;
        drawing.shine(lit ? [{position: [0, 2, 0], castsShadow: true}] : []);
        drawing.draw(encoder, view, {});
        assert.equal(room, pages);
        assert.equal(live.get('atlas').size, 4 * 128 * 128 * pages);
        assert.deepEqual(live.get('shadows').size, [4096, 128 * Math.ceil(pages / 32)]);
        assert.equal(drawing.buffers.words, words);
        assert.equal(pairs - priorPairs, Number(changed));
        assert.deepEqual(cleared.splice(0), changed ? ['book', 'pages', 'lamps'] : []);
        assert.equal(!!(flags & 64), !!previous && !changed, 'discard temporal samples on a budget switch');
        previous = pages;
      }
      drawing.dispose();
      assert.equal(live.size, 0);
    }
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

/** Two pictures, one of them with pages for its large levels. A page is the same all over, but for the last one, of which more is told than there is. */
const PAGES = 5, TABLE = 8 + 5 * 2, LONG = 6;
function album(change = () => {}) {
  const words = new Uint32Array(TABLE + 2 * PAGES + LONG * PAGES);
  words.set([0x53434950, 1, 2, PAGES, TABLE, 0, 0, 0, 256, 128, 0, 0b0001, 0xff804020, 64, 1, 4, 0b1000, 0x00010203]);
  for (let k = 0; k < PAGES; k++) {
    words.set([TABLE + 2 * PAGES + LONG * k, 4 * LONG], TABLE + 2 * k);
    words.set([256 << 16 | Number(k === PAGES - 1), k, k, k, k, k], TABLE + 2 * PAGES + LONG * k);
  }
  change(words);
  return words;
}

test('the pages of a picture go from the finest level to the last page, that has all the small ones', () => {
  for (const [size, large, many, last] of [[[8192, 8192], 7, 5461, 13], [[512, 256], 3, 11, 9], [[64, 64], 0, 0, 6], [[1, 1], 0, 0, 0], [[32768, 1], 9, 511, 15]]) {
    const own = shelfOf(size);
    assert.deepEqual([own.large, own.pages.length, own.levels], [large, many + 1, last + 1], size.join());
    assert.deepEqual(own.pages.at(-1), {level: large, at: [0, 0]});
    own.pages.forEach(({level, at}, k) => assert.ok(k === 0 || level > own.pages[k - 1].level || at[1] * 1e6 + at[0] > own.pages[k - 1].at[1] * 1e6 + own.pages[k - 1].at[0], `${size}: ${k}`));
  }
  for (const size of [[3, 4], [65536, 2], [0, 1], [4], [2.5, 2]]) assert.throws(() => shelfOf(size), error => error instanceof TypeError && /powers of two/.test(error.message), size.join());
});

test('of a file of pictures only its index is read, and then the pages that are asked for', async () => {
  const bytes = new Uint8Array(album().buffer), asked = [];
  for (const from of [bytes, bytes.buffer, new Blob([bytes]), async (a, b) => { asked.push([a, b]); return bytes.slice(a, b).buffer; }]) {
    const {pictures} = await openPictures(from);
    assert.deepEqual(pictures.map(({size, beyond, first, mean, pages}) => ({size, beyond, first, mean, pages: pages.length})), [
      {size: [256, 128], beyond: ['mirrored', 'again'], first: 0, mean: [0x20, 0x40, 0x80, 0xff], pages: 4},
      {size: [64, 1], beyond: ['again', 'last'], first: 4, mean: [3, 2, 1, 0], pages: 1}]);
    // What a matter says of them: which page is the first, the sides as powers of two and what is beyond them, and the mean.
    assert.deepEqual(pictures.map(toldOf), [[0, 8 | 7 << 4 | 1 << 8 | 1 << 16, 0xff804020], [4, 6 | 2 << 10 | 1 << 16, 0x00010203]]);
  }
  assert.deepEqual(asked, [[0, 32], [0, 4 * (TABLE + 2 * PAGES)]]);
  // Of several files one after the other: each page is asked of the one that has it.
  const both = [bytes, async (a, b) => { asked.push([a, b]); return bytes.slice(a, b).buffer; }], {pictures, page} = await openPictures(both);
  assert.deepEqual(pictures.map(({first}) => first), [0, 4, 5, 9]);
  asked.length = 0;
  // Those that are asked for at once are read at once; and each of them is its own.
  const at = k => 4 * (TABLE + 2 * PAGES + LONG * k), some = await Promise.all([page(PAGES + 2), page(PAGES + 1)]);
  assert.deepEqual([some.map(own => [own.length, own[4]]), asked], [[[24, 2], [24, 1]], [[at(1), at(3)]]]);
  await assert.rejects(page(PAGES + 4), /page 4 is not whole/);
  const short = album(w => { w[TABLE + 1] = 28 * LONG; });
  await assert.rejects((await openPictures(short)).page(0), /page 0 is cut short/);
  for (const [why, broken] of [[/no file of pictures/, new Uint8Array(40)], [/no file of pictures/, new Uint8Array(8)], [/edition 2, and edition 1 is read/, album(w => { w[1] = 2; })],
    [/not told where they should be/, album(w => { w[4] = 19; })], [/not as many pages/, album(w => { w[3] = 4; })], [/do not follow/, album(w => { w[15] = 2; })],
    [/powers of two/, album(w => { w[8] = 255; })], [/beyond a picture/, album(w => { w[11] = 3; })], [/ends before/, album().subarray(0, 20)]]) {
    await assert.rejects(openPictures(broken), error => error instanceof TypeError && why.test(error.message), String(why));
  }
});

test('a file is read a part at a time, and what nobody has begun to read is called back', async () => {
  // Two files, each with a picture whose pages lie so far apart that each is read by itself.
  const shelf = shelfOf([2048, 2048]), pages = shelf.pages.length, table = 13, reads = [], one = new Uint8Array(new Uint32Array([256 << 16, 0, 0, 0, 0, 0]).buffer);
  const index = new Uint32Array(table + 2 * pages), at = k => 1e6 + 200_000 * k;
  index.set([0x53434950, 1, 1, pages, table, 0, 0, 0, 2048, 2048, 0, 0, 0xffffffff]);
  for (let k = 0; k < pages; k++) index.set([at(k) / 4, 24], table + 2 * k);
  const file = name => async (from, to) => {
    if (from === 0) return index.slice(0, to / 4).buffer;
    await new Promise(good => { reads.push([name, (from - 1e6) / 200_000, good]); });
    return one.slice().buffer;
  };
  const source = await openPictures([file('a'), file('b')]), came = [], settle = () => new Promise(done => { setImmediate(done); });
  const ask = (...some) => some.forEach(which => source.page(which).then(page => { assert.equal(page.length, 24); came.push(which); }));
  const waiting = () => reads.map(([name, k]) => name + k).join(' '), answer = async many => { for (const [, , good] of reads.splice(0, many)) good(); await settle(); };
  // As many as are read at once, and then those that have to wait.
  const first = Array.from({length: 32}, (_, k) => 40 + k), names = first.map(k => 'a' + k);
  ask(...first, 20, 19, 18, pages + 3, 11, 10, 9);
  await settle();
  assert.equal(waiting(), names.join(' '), 'thirty-two at once of all files, those first that were asked for first');
  await answer(2);
  assert.deepEqual([came, waiting()], [[40, 41], [...names.slice(2), 'a20', 'a19'].join(' ')]);
  // Somewhere else 10 is still looked at, and 9 and 11 are not; what is on its way comes, looked at or not: what a function of one's own reads
  // cannot be broken off.
  assert.deepEqual(source.forget(which => which !== 11 && which !== 9, true), [11, 9]);
  ask(100, 9);
  await settle();
  await answer(Infinity);
  assert.equal(waiting(), 'a18 b3 a10 a100 a9');
  await answer(Infinity);
  assert.deepEqual(came.sort((a, b) => a - b), [9, 10, 18, 19, 20, ...first, 100, pages + 3].sort((a, b) => a - b));
  assert.deepEqual(source.forget(() => false), []);
});

test('of a page is known whether it is whole before it is given to the graphics processor', () => {
  // Two planes that are told by waves, the last of which has half as many rows: where each row begins, in halves of a word.
  const page = (change = () => {}) => { const halves = new Uint16Array(12 + 27 + 27 + 2); halves.set([1 | 1 << 8, 256]); for (let k = 0; k < 27; k++) halves[12 + k] = 39 + k; change(halves); return new Uint8Array(halves.buffer); };
  assert.ok(isWhole(page()));
  assert.ok(isWhole(new Uint8Array(new Uint32Array([256 << 16, 0, 0, 0, 0, 0]).buffer)), 'and one that is the same all over');
  for (const [why, own] of [['no bytes', page().buffer], ['nothing', new Uint8Array(0)], ['half of its last word', page().subarray(0, 134)], ['cut short', page().subarray(0, 68)], ['another plane', page(w => { w[0] |= 1 << 9; })],
    ['no step', page(w => { w[1] = 0; })], ['a row before the first', page(w => { w[12] = 38; })], ['one after the end', page(w => { w[38] = 68; })], ['one before that before it', page(w => { w[20] = 40; })]]) assert.equal(isWhole(own), false, why);
});

/** What a gallery gave the graphics processor in a frame, all of it at once: for each page where it is told, from which word to which; which one it is; and where it goes, with the one that hung there. */
const loaded = wrote => {
  if (!wrote.length) return [];
  const [[at, words], ...more] = wrote, rows = [];
  assert.deepEqual([at, more.length, words.length <= frame.hang.words], [0, 0, true]);
  for (let k = 0; words[k]; k += frame.hang.table) rows.push([...words.subarray(k, k + frame.hang.table)]);
  return rows;
};

test('pages that have come are opened and hung where there is room, some at once, and what nobody looks at makes place', async () => {
  const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, UNIFORM: 64, MAP_READ: 1}, GPUMapMode: {READ: 1}}, before = Object.keys(names).map(name => [name, globalThis[name]]);
  Object.assign(globalThis, names);
  try {
    const wrote = [], done = [], device = {queue: {writeBuffer: ({label}, at, data, from = 0, many = data.length) => { if (label === 'arrived') wrote.push([at, data.slice(from, from + many)]); }}, createBindGroup: own => own, createBuffer: own => ({...own, destroy() {}, mapAsync: async () => {}, unmap() {}, getMappedRange: () => looked.buffer.slice(0)})};
    const encoder = {beginComputePass: () => ({setBindGroup() {}, setPipeline(name) { done.push([name]); }, dispatchWorkgroups(...own) { done.at(-1).push(...own); }, end() {}}), copyBufferToBuffer() {}, clearBuffer() {},
      copyBufferToTexture({offset, bytesPerRow}, {texture, origin}, [wide]) { done.push([texture, offset, bytesPerRow, wide, ...origin]); }};
    // Two layers for 98 pages, and 64 pictures of 512 x 512: 21 pages each, the last of which stays.
    const shelf = shelfOf([512, 512]), many = shelf.pages.length, pictures = Array.from({length: 64}, (_, k) => ({...shelf, beyond: ['again', 'again'], first: k * many, mean: [0, 0, 0, 0]}));
    const looked = new Uint32Array(Math.ceil(64 * many / 32)), asked = [];
    // Some are as long as a page can be, or nearly.
    const later = 63 * many, pageOf = which => new Uint8Array(new Uint32Array(which >= later && which < later + 3 ? 32000 : 6).fill(256 << 16, 0, 1).buffer);
    const wall = {open: {pipeline: 'open'}, lay: {pipeline: 'press'}, laid: 'laid', sheets: {colors: 'colors', leans: 'leans', grains: 'grains', hollows: 'hollows'}, leaves: 'leaves', asked: {size: 4 * looked.length}};
    const gallery = createGallery(device, {hang: frame.hang, how: frame.hang.pressed, wall, squares: 60, source: {pictures, page: async which => { asked.push(which); if (which === 3) throw new Error('torn'); return pageOf(which); }}});
    const settle = () => new Promise(resolve => { setImmediate(resolve); });
    let count = 0;
    const draw = async () => { wrote.length = done.length = 0; gallery.hang(encoder, 'common', ++count); gallery.look(encoder, count); await settle(); };
    await settle();
    assert.deepEqual(asked, pictures.map(({first}) => first + many - 1), 'the last page of each before anything else');
    await draw();
    const begins = frame.hang.table * (frame.hang.most + 1), square = k => Math.floor(k / 49) << 8 | Math.floor(k % 49 / 7) << 4 | k % 7 + 1;
    assert.deepEqual(loaded(wrote), Array.from({length: 64}, (_, k) => [begins + 6 * k, begins + 6 * k + 6, k * many + many - 1, square(k), 0xffffffff]));
    assert.deepEqual([...wrote[0][1].subarray(begins)], Array.from({length: 64}, () => [256 << 16, 0, 0, 0, 0, 0]).flat());
    assert.deepEqual(done.slice(0, 7), [['open', 39], ['press', 6, 6, 8], ['colors', 0, 768, 144, 0, 0, 0], ['leans', 27648, 768, 144, 0, 0, 0], ['grains', 55296, 768, 144, 0, 0, 0], ['hollows', 82944, 256, 72, 0, 0, 0], ['colors', 87552, 768, 144, 144, 0, 0]]);
    assert.deepEqual([done.filter(([name]) => name === 'open').length, done.at(-1)], [8, ['hollows', 7 * 87552 + 82944, 256, 72, 0, 2 * 72, 1]]);
    // Of what a frame looks at the coarser comes first; what is torn is not asked for again, and what is coarser is of use in its stead.
    looked[0] = 0b1000 | 1 << 16;
    asked.length = 0;
    const hung = [];
    for (let k = 0; k < 4; k++) {
      await draw();
      hung.push(...loaded(wrote).map(own => own.slice(2)));
    }
    assert.deepEqual([asked, gallery.lost], [[16, 3, 17], [[3, 'torn']]]);
    assert.deepEqual(hung, [[16, square(64), 0xffffffff], [17, square(65), 0xffffffff]]);
    assert.deepEqual([gallery.told().hanging, gallery.told().waiting, gallery.crowded], [66, 0, false]);
    // More than there is room for: all is asked for more coarsely, and nothing that somebody looks at is taken down.
    const gone = [], came = [], down = () => { for (const [, , which, , old] of loaded(wrote)) { came.push(which); if (old !== 0xffffffff) gone.push(old); } };
    looked.fill(0xffffffff);
    for (let k = 0; k < 4; k++) { await draw(); down(); }
    assert.ok(gallery.crowded && gallery.finer > 0.4 * 2, String(gallery.finer));
    assert.deepEqual([gallery.told().hanging, gone], [98, []]);
    // Nobody looks at those any more, but at three that are long: they take the place of others, and never that of a last page.
    looked.fill(0);
    for (const k of [0, 1, 2]) looked[later + k >> 5] |= 1 << (later + k & 31);
    came.length = 0;
    for (let k = 0; k < 40; k++) { await draw(); down(); }
    assert.deepEqual([came.toSorted((a, b) => a - b), gone.length, gone.filter(which => which % many === many - 1)], [[0, 1, 2].map(k => later + k), 3, []]);
    gallery.dispose();
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

test('in a frame no more pages are hung than there is room for on their way, and what was too much is tried again ever more seldom', async () => {
  const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, UNIFORM: 64, MAP_READ: 1}, GPUMapMode: {READ: 1}}, before = Object.keys(names).map(name => [name, globalThis[name]]);
  Object.assign(globalThis, names);
  try {
    const wrote = [], looked = new Uint32Array(7), device = {queue: {writeBuffer: ({label}, at, data, from = 0, many = data.length) => { if (label === 'arrived') wrote.push([at, data.slice(from, from + many)]); }}, createBindGroup: own => own, createBuffer: own => ({...own, destroy() {}, mapAsync: async () => {}, unmap() {}, getMappedRange: () => looked.buffer.slice(0)})};
    const encoder = {beginComputePass: () => ({setBindGroup() {}, setPipeline() {}, dispatchWorkgroups() {}, end() {}}), copyBufferToBuffer() {}, clearBuffer() {}, copyBufferToTexture() {}}, shelf = shelfOf([1024, 1024]), many = shelf.pages.length, long = 32000;
    const page = new Uint8Array(new Uint32Array(long).fill(256 << 16, 0, 1).buffer), pictures = [0, 1].map(k => ({...shelf, beyond: ['again', 'again'], first: k * many, mean: [0, 0, 0, 0]}));
    const gallery = createGallery(device, {hang: frame.hang, how: frame.hang.plain, wall: {open: {}, lay: {}, sheets: {}, asked: {size: 4 * looked.length}}, squares: 98, source: {pictures, page: () => page}});
    let count = 0;
    const draw = async () => { wrote.length = 0; gallery.hang(encoder, 'common', ++count); gallery.look(encoder, count); await new Promise(resolve => { setImmediate(resolve); }); };
    await draw();
    // Fifty of those, for which there would be squares.
    looked.set([0xffffffff, 0x3ffff]);
    const each = [];
    for (let k = 0; k < 4; k++) { await draw(); each.push(loaded(wrote).length); }
    assert.equal(Math.max(...each), Math.floor((frame.hang.words - frame.hang.table * (frame.hang.most + 1)) / long));
    // As fine as it should be all are too many, and a little more coarsely next to none.
    const turned = [];
    let last = gallery.finer;
    for (let k = 0; k < 4000; k++) {
      looked.fill(gallery.finer < 0.5 ? 0xffffffff : 0);
      looked[0] |= 1;
      await draw();
      if (gallery.finer !== last) turned.push(count);
      last = gallery.finer;
    }
    const waits = turned.slice(1).map((at, k) => at - turned[k]).filter(own => own > 40);
    assert.ok(waits.length >= 3 && waits.every((own, k) => k === 0 || own > 1.8 * waits[k - 1]), JSON.stringify(turned));
    gallery.dispose();
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

test('where one sees another place altogether all of it is there some frames later, and no more is asked for at once than comes soon', async () => {
  const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, UNIFORM: 64, MAP_READ: 1}, GPUMapMode: {READ: 1}}, before = Object.keys(names).map(name => [name, globalThis[name]]);
  Object.assign(globalThis, names);
  try {
    // 48 pictures of 2048 x 2048 on 1,470 squares. One place shows sixteen of them, the next one others, as finely as all is told.
    const shelf = shelfOf([2048, 2048]), many = shelf.pages.length, pictures = Array.from({length: 48}, (_, k) => ({...shelf, beyond: ['again', 'again'], first: k * many, mean: [0, 0, 0, 0]}));
    const looked = new Uint32Array(Math.ceil(48 * many / 32)), page = new Uint8Array(new Uint32Array(6).fill(256 << 16, 0, 1).buffer);
    const device = {queue: {writeBuffer() {}}, createBindGroup: own => own, createBuffer: own => ({...own, destroy() {}, mapAsync: async () => {}, unmap() {}, getMappedRange: () => looked.buffer.slice(0)})};
    const encoder = {beginComputePass: () => ({setBindGroup() {}, setPipeline() {}, dispatchWorkgroups() {}, end() {}}), copyBufferToBuffer() {}, clearBuffer() {}, copyBufferToTexture() {}};
    let count = 0, takes = 0, away = 0, most = 0;
    const coming = [], source = {pictures, page: () => { away++; most = Math.max(most, away); return new Promise(good => { coming.push([count + takes, good]); }); }};
    const open = source => createGallery(device, {hang: frame.hang, how: frame.hang.pressed, wall: {open: {}, lay: {}, sheets: {}, asked: {size: 4 * looked.length}}, squares: 1470, source});
    let gallery = open(source);
    const settle = () => new Promise(resolve => { setImmediate(resolve); });
    const begins = [0, 1, 2, 3].map(level => shelf.pages.findIndex(own => own.level === level));
    /** Of each of its pictures as many of the 256 pages of the finest as `wide` says and as all is told more coarsely than that; and a quarter of them half as fine. */
    const look = (first, wide) => {
      looked.fill(0);
      const finest = Math.round(256 * wide / Math.max(gallery.finer / 0.4, 1) ** 2);
      for (let k = first; k < first + 16; k++) for (let level = 0; level < 4; level++) for (let own = 0; own < Math.min(finest >> 2 * level, 256 >> 2 * level); own++) {
        const which = k * many + begins[level] + own;
        looked[which >> 5] |= 1 << (which & 31);
      }
    };
    let read = () => { for (let k = coming.length - 1; k >= 0; k--) if (coming[k][0] <= count) { away--; coming.splice(k, 1)[0][1](page); } };
    const draw = async (first, wide) => {
      read();
      await settle();
      gallery.hang(encoder, 'common', ++count);
      look(first, wide);
      gallery.look(encoder, count);
      await settle();
    };
    /** After how many frames nothing lacks that is looked at, and goes on so. */
    const whole = async (first, wide) => {
      let last = 0;
      for (let k = 1; k <= 60; k++) { await draw(first, wide); const {waiting, lacking} = gallery.told(); if (waiting || lacking) last = k; }
      return last;
    };
    await whole(0, 0.2);
    assert.equal(gallery.finer, Math.fround(0.4), 'there is room for all of it');
    const fits = [await whole(16, 0.2), await whole(32, 0.2), await whole(0, 0.2)];
    assert.ok(Math.max(...fits) <= 16, `another place that has room, after ${fits} frames`);
    // Three times as many as there is room for, and back.
    const larger = [await whole(16, 0.8), await whole(32, 0.8), await whole(0, 0.2), await whole(16, 0.8)];
    assert.ok(Math.max(...larger) <= 24 && gallery.finer > 0.45, `one that has none, after ${larger} frames, ${gallery.finer}`);
    // From far away: at first so many are asked for as if it were near, and then fewer and fewer.
    takes = 45;
    most = 0;
    for (let k = 0; k < 40; k++) await whole(16 * (k % 3), 0.8);
    most = 0;
    await whole(0, 0.8);
    await whole(16, 0.8);
    assert.ok(most <= 560, `${most} on their way at once`);
    gallery.dispose();
    // Whoever reads has 96 pages in hand, each for three frames, and the others wait: what was asked for at a place that one has left is called back.
    const waits = [], hands = [], turns = [];
    gallery = open({pictures, page: which => new Promise(good => { waits.push([which, good]); }), forget: (stays, anew) => {
      turns.push(anew);
      const gone = waits.filter(([which]) => !stays(which));
      for (const own of gone) waits.splice(waits.indexOf(own), 1);
      return gone.map(([which]) => which);
    }});
    read = () => {
      while (hands.length && hands[0][0] <= count) hands.shift()[1](page);
      while (hands.length < 96 && waits.length) hands.push([count + 3, waits.shift()[1]]);
    };
    await whole(0, 0.2);
    const alone = await whole(16, 0.2);
    for (let k = 0; k < 4; k++) await draw(32, 0.2);
    const after = await whole(0, 0.2);
    assert.ok(after <= alone + 4, `after ${after} frames, and after ${alone} where nobody looked elsewhere before`);
    // And what was called back is asked for again.
    assert.ok(await whole(32, 0.2) < 60);
    // That one has just turned away is said once for each time, and not again while the new place is still coming.
    turns.length = 0;
    await whole(0, 0.2);
    assert.deepEqual([turns.filter(Boolean).length, turns[0], turns.length > 1], [1, true, true], `${turns}`);
    gallery.dispose();
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

test('a picture that there is not, or has no room, is refused', async () => {
  const pictures = await openPictures(album());
  assert.throws(() => createVirtualGeometry({}, {surfaces: [file()], format: 'rgba8unorm', pictures, rooms: {leaves: 0}}), error => error instanceof TypeError && /has no room for them/.test(error.message));
});

test('where only some surfaces may have a picture the pixels are lit sort by sort, each by a program of its own in the tiles that have some of it', async () => {
  const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, INDEX: 16, INDIRECT: 256, UNIFORM: 64, MAP_READ: 1, VERTEX: 32}, GPUShaderStage: {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4},
    GPUTextureUsage: {RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4, COPY_SRC: 1, STORAGE_BINDING: 8, COPY_DST: 2}};
  const before = Object.keys(names).map(name => [name, globalThis[name]]), held = own => ({...own, destroy() {}, createView: () => ({})});
  Object.assign(globalThis, names);
  try {
    let drawn = [], sorted = 0;
    const pass = ({label}) => ({setIndexBuffer() {}, dispatchWorkgroupsIndirect() {}, drawIndexedIndirect() {}, end() {}, setBindGroup() {},
      setPipeline(own) { if (label === 'shade') drawn.push(own); }, dispatchWorkgroups(x, y) { if (label === 'sort') sorted = x * y; }, draw() { if (label === 'shade') drawn.push('all'); },
      setVertexBuffer: (_, own, at, long) => drawn.push([own.label, at, long]), drawIndirect: (own, at) => drawn.push([own.label, at])});
    const made = async ({vertex, fragment}) => `${vertex.entryPoint} ${['PICTURES', 'LAMPS', 'SHOWS'].filter(what => fragment.constants[what] !== 0).join(' ')}`;
    const device = {queue: {writeBuffer() {}}, features: new Set(), createBuffer: held, createTexture: held, createSampler: () => ({}), createShaderModule: () => ({}), createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}), createBindGroup: own => own, createRenderPipelineAsync: made, createComputePipelineAsync: async () => ({})};
    const encoder = {beginRenderPass: pass, beginComputePass: pass, copyBufferToBuffer() {}};
    const frame = async (rooms, more = {}, lamps = []) => {
      const drawing = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', rooms});
      await drawing.ready();
      drawing.resize(100, 60);
      drawing.make([{}]);
      drawing.stand([{surface: 0, rows: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]}]);
      drawing.shine(lamps);
      [drawn, sorted] = [[], 0];
      drawing.draw(encoder, {sun: [0, 1, 0, 0], sunlight: [1, 1, 1, 0], above: [1, 1, 1, 0], below: [1, 1, 1, 0], ...virtualView({eye: [0, 1, 5], at: [0, 0, 0]}, 100, 60), ...more}, {});
      return drawn;
    };
    assert.deepEqual(await frame({}), ['whole ', 'all'], 'one program for all, that knows of no picture');
    assert.equal(sorted, 0);
    // Two tiles of 64 by 64 pixels; and where a draw is told of each sort.
    const sorts = (own, long = 4 * 2) => [`tile ${own}`.trim(), ['sorted', 0, long], ['sorts', 0], `tile PICTURES ${own}`.trim(), ['sorted', long, long], ['sorts', 256]];
    const told = list => list.map(own => typeof own === 'string' ? own.trim() : own);
    assert.deepEqual(told(await frame({leaves: 49})), sorts(''));
    assert.equal(sorted, 2);
    assert.deepEqual(told(await frame({leaves: 49}, {}, [{position: [0, 1, 0]}])), sorts('LAMPS'));
    assert.deepEqual(told(await frame({leaves: 49}, {show: 1})), ['whole PICTURES LAMPS SHOWS', 'all'], 'for whoever wants to see what no picture shows');
    assert.equal(sorted, 0);
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

test('while something moves the world that light meets is told a part in each frame, and is met once it is whole', async () => {
  // A device that keeps what it was asked for.
  const before = Object.keys(names).map(name => [name, globalThis[name]]), seen = [], held = own => ({...own, destroy() {}, createView: () => ({})});
  Object.assign(globalThis, names);
  try {
    const pass = ({label}) => ({setPipeline() {}, setIndexBuffer() {}, dispatchWorkgroupsIndirect() {}, drawIndexedIndirect() {}, draw() {}, end() {},
      dispatchWorkgroups(x, y = 1, z = 1) { if (label === 'near, unfold') seen.push(x * y * z); },
      setBindGroup(k, own) { if (k === 1 && own.label === 'follow') seen.push(own.entries.find(({binding}) => binding === 0).resource.buffer.label); }});
    let view;
    const late = [];
    const device = {queue: {writeBuffer: ({label}, _, data) => { if (label === 'view') view = new Float32Array(data.slice(0)); }}, createBuffer: held, createTexture: held, createSampler: () => ({}), createShaderModule: () => ({}), createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}), createBindGroup: own => own, createRenderPipelineAsync: async () => ({}), createComputePipelineAsync: async () => ({}),
      createComputePipeline(own) { late.push(own.label); return own; }};
    const encoder = {beginRenderPass: pass, beginComputePass: pass, copyBufferToBuffer(from, _, to) { if (/^near(, next)?$/.test(to.label ?? '')) seen.push(`after ${from.label}`); }};
    const drawing = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', rooms: {near: 3000}});
    await drawing.ready();
    drawing.resize(64, 64);
    drawing.make([{}, {emissive: [1, 0, 0]}]);
    const look = eye => ({sun: [0, 1, 0, 0], sunlight: [1, 1, 1, 0], above: [1, 1, 1, 0], below: [1, 1, 1, 0], ...virtualView({eye, at: [0, 0, 0]}, 64, 64), bounced: true});
    const frame = (x, eye = [0, 1, 5], matter = 0, scale = 1) => {
      seen.length = 0;
      if (x !== null) drawing.stand([{surface: 0, rows: [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0], matter, scale}]);
      drawing.draw(encoder, look(eye), {});
      return [...seen, ...seen.length > 1 ? [`${view[91]} of ${view[90]}`] : []].join(', ').replaceAll('near, next', 'one').replaceAll('near', 'other');
    };
    // The first eight are told at once, one time into the one and one into the other.
    assert.deepEqual(late, [], 'no synchronous pipelines before a view asks for bounced light');
    for (let k = 0; k < 8; k++) assert.equal(frame(0.1 * k), k % 2 ? 'after one, 3000, other, 0 of 3' : 'after other, 3000, one, 0 of 3', `frame ${k}`);
    assert.equal(late.filter(name => name === 'begin_near').length, 1, 'near is compiled once and reused');
    const parts = [0, 1].flatMap(k => k ? ['after one, 1000, one, 0 of 3', '1000, one, 1 of 3', '1000, other, 2 of 3'] : ['after other, 1000, other, 0 of 3', '1000, other, 1 of 3', '1000, one, 2 of 3']);
    assert.deepEqual(parts.map((_, k) => frame(1 + 0.1 * k)), parts, 'and the next ones a part in each frame');
    // What stands still again is told once more, for it moved while it was told; and then no more.
    assert.deepEqual(Array.from({length: 24}, () => frame(1.5)), [...parts.slice(0, 3), ...Array(21).fill('one')]);
    // What changes then is told at once; so is what is seen from quite another place. A walk is not.
    assert.equal(frame(3), 'after one, 3000, other, 0 of 3');
    assert.equal(frame(3), 'other');
    assert.equal(frame(null, [20, 1, 5]), 'after other, 3000, one, 0 of 3');
    assert.deepEqual([1.5, 1.6, 1.7, 1.8].map(x => frame(null, [20 + x, 1, 5])), [...parts.slice(3), 'other']);
    // Even at rest the surface can start emitting or its declared scale can change.
    const eye = [21.8, 1, 5];
    for (let k = 0; k < 24; k++) assert.equal(frame(3, eye), 'other');
    assert.equal(frame(3, eye, 1), 'after other, 3000, one, 0 of 3');
    for (let k = 0; k < 24; k++) assert.equal(frame(3, eye, 1), 'one');
    assert.equal(frame(3, eye, 1, 2), 'after one, 3000, other, 0 of 3');
    assert.equal(frame(3, eye, 1, 2), 'other');
    // Native (halton(k, 3) - 0.5f32).to_bits(), in phase with the x samples.
    // The full period catches differences lost in an averaged image comparison.
    const vertical = [3190467242, 1042983596, 3200719986, 3177418296, 1049508068, 3196991716, 1029934656, 1053236338,
      3203205499, 3187981728, 1045469108, 3199477229, 3164058656, 1050750824, 3195438270, 1035837744];
    const horizontal = [0, -.25, .25, -.375, .125, -.125, .375, -.4375, .0625, -.1875, .3125, -.3125, .1875, -.0625, .4375, -.46875];
    const phases = new Set();
    for (let i = 0; i < 16; i++) {
      drawing.draw(encoder, {...look(eye), steady: true}, {});
      const k = horizontal.indexOf(view[64]);
      assert.equal(new Uint32Array(view.buffer)[65], vertical[k]);
      phases.add(k);
    }
    assert.equal(phases.size, 16);
    const history = (bounced, reflections = false, cut = false) => {
      drawing.draw(encoder, {...look(eye), steady: true, bounced, reflections, cut}, {});
      return (new Uint32Array(view.buffer)[40] & 64) !== 0;
    };
    assert.deepEqual([history(false), history(false, true), history(true), history(true)],
      [false, true, false, true], 'direct and bounced views cannot share a lighting history');
    assert.deepEqual([history(true, true), history(true, true), history(true), history(true, false, true)],
      [false, true, false, false], 'reflection changes and cuts discard the previous lighting');
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

test('the bones of what bends are told behind all things, with where they were in the last frame, and with where all is that they carry', async () => {
  const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, INDEX: 16, INDIRECT: 256, UNIFORM: 64, MAP_READ: 1}, GPUShaderStage: {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4},
    GPUTextureUsage: {RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4, COPY_SRC: 1, STORAGE_BINDING: 8}};
  const before = Object.keys(names).map(name => [name, globalThis[name]]), held = own => ({...own, destroy() {}, createView: () => ({})}), made = [];
  Object.assign(globalThis, names);
  try {
    const sizes = {}, done = [], pass = () => ({setPipeline: ({label}) => done.push(label), setIndexBuffer() {}, dispatchWorkgroupsIndirect() {}, drawIndexedIndirect() {}, draw() {}, end() {}, dispatchWorkgroups() {}, setBindGroup() {}});
    let told;
    const device = {queue: {writeBuffer: ({label}, _, data) => { if (label === 'things') told = {numbers: new Float32Array(data.slice(0)), words: new Uint32Array(data.slice(0))}; }}, createBuffer: own => { sizes[own.label] = own.size; return held(own); }, createTexture: held, createSampler: () => ({}), createShaderModule: () => ({}), createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}), createBindGroup: own => own, createRenderPipelineAsync: async own => { made.push(own.fragment.constants); return own; }, createComputePipelineAsync: async own => { made.push(own.compute.constants); return own; }};
    const encoder = {beginRenderPass: pass, beginComputePass: pass, copyBufferToBuffer() {}};
    // Three bones, the last of which carries nothing. A step of its grid is 1/64 of a metre.
    const boxes = [1, 0, 0, 0.5, 0.25, 0.25, 2, 0, 0, 0.5, 0.125, 0.125, 0, 0, 0, -1, -1, -1], step = 1 / 64;
    const bent = file((words, numbers) => { words[24] = 3; words[25] = words.length; }), whole = new Uint32Array(bent.length + boxes.length);
    whole.set(bent);
    new Float32Array(whole.buffer).set(boxes, bent.length);
    assert.deepEqual([readClusters(whole).bones, [...readClusters(whole).boxes]], [3, boxes]);
    assert.throws(() => readClusters(whole.subarray(0, -1)), /not as long as it says/);
    const drawing = createVirtualGeometry(device, {surfaces: [file(), whole], format: 'rgba8unorm'});
    await drawing.ready();
    assert.ok(made.length > 20 && made.every(own => own.BENDS === 1), 'programs that know of bones');
    drawing.resize(64, 64);
    const look = {sun: [0, 1, 0, 0], sunlight: [1, 1, 1, 0], above: [1, 1, 1, 0], below: [1, 1, 1, 0], ...virtualView({eye: [0, 1, 5], at: [0, 0, 0]}, 64, 64)};
    const near = (a, b, why) => { assert.equal(a.length, b.length, why); a.forEach((x, k) => assert.ok(Math.abs(x - b[k]) < 1e-5 * (1 + Math.abs(b[k])), `${why}: ${x} and not ${b[k]}`)); };
    // As a scene has them: matrices, column after column. The nodes turn, and what leads to them from the surface at rest stays.
    const offsets = [[-1, 0, 0], [-2, 0, 0], [0, 0, 0]].map(at => new Matrix4().makeTranslation(...at).toArray());
    const nodes = turn => [[1, 0, 0], [1.5, 1, 0], [0, 0, 0]].map((at, k) => new Matrix4().compose(new Vector3(...at), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), k * turn), new Vector3(1, 1, 1)));
    const pose = turn => carriedBy(nodes(turn).map(own => own.toArray()), offsets);
    const meant = (turn, k) => { const [a, b, c, d, e, f, g, h, i, j, l, m] = nodes(turn)[k].clone().multiply(new Matrix4().fromArray(offsets[k])).transpose().elements; return [a, b, c, d / step, e, f, g, h / step, i, j, l, m / step]; };
    // A thing of the one surface, and two of the other: one that bends, twice as large and elsewhere, and one that nobody bends.
    const at = [2, 0, 0, 10, 0, 2, 0, 0, 0, 0, 2, 0], one = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    const stand = turn => drawing.stand([{surface: 0, rows: one}, {surface: 1, rows: at, scale: 2, bones: pose(turn)}, {surface: 1, rows: one}]);
    const entry = k => ({now: [...told.numbers.subarray(28 * k, 28 * k + 12)], before: [...told.numbers.subarray(28 * k + 12, 28 * k + 24)], bones: told.words[28 * k + 27]});
    stand(0);
    assert.equal(told.words.length, 28 * (3 + 1 + 3));
    // Behind the matrices of all things: where the vertices of each cluster begin that may be drawn, and where each of them is and was.
    assert.equal(sizes.fronts, 48 * (3 + 1 + 3) + 4 * 2 * 65536 + 32 * 2 ** 20, 'room for what bones carry');
    assert.deepEqual([0, 1, 2].map(k => entry(k).bones), [0, 3, 0], 'where the bones of each begin');
    for (let k = 0; k < 3; k++) { near(entry(4 + k).now, meant(0, k), `bone ${k}`); near(entry(4 + k).before, meant(0, k), `bone ${k} before`); }
    // From 0.5 to 1.5 the first one carries it nowhere, and the second one has it a half to the left and one up.
    const all = entry(3);
    near(all.now.slice(4, 7), [1.25, 0.4375, 0], 'the middle of the box');
    near(all.now.slice(8, 11), [0.75 + step, 0.6875 + step, 0.25 + step], 'half of the box');
    near(all.now.slice(0, 3), [12.5, 0.875, 0], 'the middle of the ball, in the world');
    near([all.now[3]], [2.0002 * Math.hypot(0.75 + step, 0.6875 + step, 0.25 + step)], 'how large the ball is');
    assert.equal(all.now[7], 0, 'none of them has moved yet');
    drawing.draw(encoder, look, {});
    stand(0.3);
    near(entry(5).now, meant(0.3, 1), 'a bone that turns');
    near(entry(5).before, meant(0, 1), 'and where it was in the last frame');
    assert.deepEqual([entry(3).now[7], entry(1).now, entry(1).before], [1, at, at], 'they have moved, and the thing has not');
    // Told twice before a frame is drawn, it still goes on from the last one that was.
    stand(0.5);
    near(entry(5).before, meant(0, 1), 'what no frame was drawn of is nothing that was');
    drawing.draw(encoder, look, {});
    // Nobody says more of it: the next frame has it at rest.
    drawing.draw(encoder, look, {});
    for (let k = 0; k < 7; k++) assert.deepEqual(entry(k).before.slice(0, 7), entry(k).now.slice(0, 7), `what stands at ${k} rests`);
    assert.equal(entry(3).now[7], 0);
    assert.throws(() => drawing.stand([{surface: 1, rows: one, bones: new Float32Array(24)}]), /hangs on 3 bones, and 2 are told/);
    // A drawing of nothing that bends has programs that were made without it.
    made.length = 0;
    await createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm'}).ready();
    assert.ok(made.length > 20 && made.every(own => own.BENDS === 0));
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});

test('what moves has its shadow apart from that of what stands, from when it begins until a while after it came to rest', async () => {
  const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, INDEX: 16, INDIRECT: 256, UNIFORM: 64, MAP_READ: 1}, GPUShaderStage: {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4},
    GPUTextureUsage: {RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4, COPY_SRC: 1, STORAGE_BINDING: 8}};
  const before = Object.keys(names).map(name => [name, globalThis[name]]);
  Object.assign(globalThis, names);
  try {
    const sizes = {}, gone = [], held = own => ({...own, destroy() { gone.push(own.label); }, createView: () => ({})});
    let done = [], bound = 0;
    const pass = () => ({setPipeline: ({label}) => done.push(label), setIndexBuffer() {}, dispatchWorkgroupsIndirect() {}, drawIndexedIndirect() {}, draw() {}, end() {}, dispatchWorkgroups() {}, setBindGroup() {}});
    const device = {queue: {writeBuffer() {}}, createBuffer: own => { sizes[own.label] = own.size; return held(own); }, createTexture: held, createSampler: () => ({}), createShaderModule: () => ({}), createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}), createBindGroup: own => { bound++; return own; }, createRenderPipelineAsync: async own => own, createComputePipelineAsync: async own => own};
    const encoder = {beginRenderPass: pass, beginComputePass: pass, copyBufferToBuffer() {}};
    const drawing = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', rooms: {moving: 100}});
    await drawing.ready();
    drawing.resize(64, 64);
    const look = {sun: [0, 1, 0, 0], sunlight: [1, 1, 1, 0], above: [1, 1, 1, 0], below: [1, 1, 1, 0], ...virtualView({eye: [0, 1, 5], at: [0, 0, 0]}, 64, 64)};
    const stand = x => drawing.stand([{surface: 0, rows: [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0]}]);
    const apart = ['rouse', 'stir', 'part', 'lay_over'], draw = () => { done = []; drawing.draw(encoder, look, {}); return apart.filter(name => done.includes(name)); };
    stand(0);
    assert.deepEqual(draw(), [], 'nothing has moved');
    assert.equal(sizes.aside, 16, 'and nothing is held for what does');
    stand(1);
    assert.deepEqual(draw(), apart);
    assert.deepEqual([sizes.aside, gone.filter(name => name === 'aside').length], [4 * 16384 * 101, 1], 'a page for each that there is room for, and one that says where something is');
    // The programs count as many frames of rest as the hosts do, and one more shows that nothing moves.
    assert.match(modules['pages.wgsl'], new RegExp(`const REST = ${frame.rest}u;`));
    const known = bound;
    let many = 0;
    while (draw().length) many++;
    assert.equal(many, frame.rest + 1);
    assert.deepEqual([draw(), bound], [[], known], 'and what is bound stays');
    stand(2);
    assert.deepEqual([draw(), sizes.aside, bound], [apart, 4 * 16384 * 101, known]);
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});
