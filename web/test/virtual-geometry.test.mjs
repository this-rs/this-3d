import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PerspectiveCamera, Vector3} from 'three';
import {createVirtualGeometry, openPictures, readClusters, shelfOf, virtualView} from '../src/virtual-geometry.js';
import {toldOf} from '../src/virtual-geometry-pictures.js';
import {frame, modules} from '../src/virtual-geometry-program.js';
import {written} from '../scripts/virtual-geometry-frame.mjs';

/** The smallest file: a node, a cluster and a word of geometry, by the numbers of docs/virtual-geometry.md. */
function file(change = () => {}) {
  const words = new Uint32Array(32 + 96 + 16 + 1), numbers = new Float32Array(words.buffer);
  words.set([0x53554c43, 1, 32, 1, 128, 1, 144, 1], 0);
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
  const known = new Set(['lists', 'drawn', 'corners', 'fronts', 'matters', 'pyramid', 'table', 'leaves', 'asked', 'laid', ...Object.keys(frame.buffers), ...Object.keys(frame.tallies)]);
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
  assert.deepEqual({...told, words: null}, {words: null, triangles: 1, clusters: 1, levels: 1, depth: 1, bytes: 580, materials: 1, closed: false, center: [1, 2, 3], radius: 4, half: [1, 2, 3]});
  assert.equal(readClusters(new Uint8Array(file().buffer)).clusters, 1);
  for (const [why, broken] of [
    [/no file of clusters/, new ArrayBuffer(16)], [/no file of clusters/, new Uint8Array(581)], [/no file of clusters/, file(w => { w[0] = 0x46546c67; })],
    [/edition 7, and edition 1 is read/, file(w => { w[1] = 7; })], [/not as long as it says/, file().subarray(0, 140)], [/not as long as it says/, file(w => { w[5] = 2; })],
    [/not as long as it says/, file(w => { w[6] = 100; })], [/nothing in it/, file(w => { w[11] = 0; })], [/40 steps deep/, file(w => { w[11] = 40; })],
    [/not numbers/, file((w, n) => { n[8] = 0; })], [/not numbers/, file((w, n) => { n[19] = NaN; })], [/not numbers/, file((w, n) => { n[21] = Infinity; })],
  ]) {
    assert.throws(() => readClusters(broken), error => error instanceof TypeError && why.test(error.message), String(why));
    // And before any of the device is touched.
    if (ArrayBuffer.isView(broken) && broken instanceof Uint32Array) assert.throws(() => createVirtualGeometry({}, {surfaces: [file(), broken], format: 'rgba8unorm'}), why);
  }
});

test('more room than there can be is refused before any of the device is touched', () => {
  for (const [rooms, why] of [[{lamps: 577}, /more than 576 lamps/], [{pages: 2049}, /more than 2048 pages/], [{near: 32769}, /more than 32768 clusters around the eye/], [{leaves: 1025}, /more than 1024 pages of pictures/]]) {
    assert.throws(() => createVirtualGeometry({}, {surfaces: [file()], format: 'rgba8unorm', rooms}), error => error instanceof TypeError && why.test(error.message), String(why));
  }
});

/** Two pictures, one of them with pages for its large levels, whose pages are so many bytes of their own number. */
function album(change = () => {}) {
  const pages = 4 + 1, table = 8 + 5 * 2, words = new Uint32Array(table + 2 * pages + pages);
  words.set([0x53434950, 1, 2, pages, table, 0, 0, 0, 256, 128, 0, 0b0001, 0xff804020, 64, 1, 4, 0b1000, 0x00010203]);
  for (let k = 0; k < pages; k++) words.set([table + 2 * pages + k, 4 - k % 2], table + 2 * k);
  new Uint8Array(words.buffer, 4 * (table + 2 * pages)).forEach((_, k, all) => { all[k] = k >> 2; });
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
  assert.deepEqual(asked, [[0, 32], [0, 4 * (18 + 10)]]);
  // Of several files one after the other: each page is asked of the one that has it.
  const both = [bytes, async (a, b) => { asked.push([a, b]); return bytes.slice(a, b).buffer; }], {pictures, page} = await openPictures(both);
  assert.deepEqual(pictures.map(({first}) => first), [0, 4, 5, 9]);
  asked.length = 0;
  await assert.rejects(page(5 + 1), /createImageBitmap/);
  assert.deepEqual(asked, [[4 * (18 + 10 + 1), 4 * (18 + 10 + 1) + 3]]);
  for (const [why, broken] of [[/no file of pictures/, new Uint8Array(40)], [/no file of pictures/, new Uint8Array(8)], [/edition 2, and edition 1 is read/, album(w => { w[1] = 2; })],
    [/not told where they should be/, album(w => { w[4] = 19; })], [/not as many pages/, album(w => { w[3] = 4; })], [/do not follow/, album(w => { w[15] = 2; })],
    [/powers of two/, album(w => { w[8] = 255; })], [/beyond a picture/, album(w => { w[11] = 3; })], [/ends before/, album().subarray(0, 20)]]) {
    await assert.rejects(openPictures(broken), error => error instanceof TypeError && why.test(error.message), String(why));
  }
});

test('a picture that there is not, or has no room, is refused', async () => {
  const pictures = await openPictures(album());
  assert.throws(() => createVirtualGeometry({}, {surfaces: [file()], format: 'rgba8unorm', pictures, rooms: {leaves: 0}}), error => error instanceof TypeError && /has no room for them/.test(error.message));
});

test('while something moves the world that light meets is told a part in each frame, and is met once it is whole', async () => {
  // A device that keeps what it was asked for.
  const names = {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, INDEX: 16, INDIRECT: 256, UNIFORM: 64, MAP_READ: 1}, GPUShaderStage: {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4},
    GPUTextureUsage: {RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4, COPY_SRC: 1, STORAGE_BINDING: 8}};
  const before = Object.keys(names).map(name => [name, globalThis[name]]), seen = [], held = own => ({...own, destroy() {}, createView: () => ({})});
  Object.assign(globalThis, names);
  try {
    const pass = ({label}) => ({setPipeline() {}, setIndexBuffer() {}, dispatchWorkgroupsIndirect() {}, drawIndexedIndirect() {}, draw() {}, end() {},
      dispatchWorkgroups(x, y = 1, z = 1) { if (label === 'near, unfold') seen.push(x * y * z); },
      setBindGroup(k, own) { if (k === 1 && own.label === 'follow') seen.push(own.entries.find(({binding}) => binding === 0).resource.buffer.label); }});
    let view;
    const device = {queue: {writeBuffer: ({label}, _, data) => { if (label === 'view') view = new Float32Array(data.slice(0)); }}, createBuffer: held, createTexture: held, createSampler: () => ({}), createShaderModule: () => ({}), createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}), createBindGroup: own => own, createRenderPipelineAsync: async () => ({}), createComputePipelineAsync: async () => ({})};
    const encoder = {beginRenderPass: pass, beginComputePass: pass, copyBufferToBuffer(from, _, to) { if (/^near(, next)?$/.test(to.label ?? '')) seen.push(`after ${from.label}`); }};
    const drawing = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', rooms: {near: 3000}});
    await drawing.ready();
    drawing.resize(64, 64);
    const look = eye => ({sun: [0, 1, 0, 0], sunlight: [1, 1, 1, 0], above: [1, 1, 1, 0], below: [1, 1, 1, 0], ...virtualView({eye, at: [0, 0, 0]}, 64, 64), bounced: true});
    const frame = (x, eye = [0, 1, 5]) => {
      seen.length = 0;
      if (x !== null) drawing.stand([{surface: 0, rows: [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0]}]);
      drawing.draw(encoder, look(eye), {});
      return [...seen, ...seen.length > 1 ? [`${view[91]} of ${view[90]}`] : []].join(', ').replaceAll('near, next', 'one').replaceAll('near', 'other');
    };
    // The first eight are told at once, one time into the one and one into the other.
    for (let k = 0; k < 8; k++) assert.equal(frame(0.1 * k), k % 2 ? 'after one, 3000, other, 0 of 3' : 'after other, 3000, one, 0 of 3', `frame ${k}`);
    const parts = [0, 1].flatMap(k => k ? ['after one, 1000, one, 0 of 3', '1000, one, 1 of 3', '1000, other, 2 of 3'] : ['after other, 1000, other, 0 of 3', '1000, other, 1 of 3', '1000, one, 2 of 3']);
    assert.deepEqual(parts.map((_, k) => frame(1 + 0.1 * k)), parts, 'and the next ones a part in each frame');
    // What stands still again is told once more, for it moved while it was told; and then no more.
    assert.deepEqual(Array.from({length: 24}, () => frame(1.5)), [...parts.slice(0, 3), ...Array(21).fill('one')]);
    // What changes then is told at once; so is what is seen from quite another place. A walk is not.
    assert.equal(frame(3), 'after one, 3000, other, 0 of 3');
    assert.equal(frame(3), 'other');
    assert.equal(frame(null, [20, 1, 5]), 'after other, 3000, one, 0 of 3');
    assert.deepEqual([1.5, 1.6, 1.7, 1.8].map(x => frame(null, [20 + x, 1, 5])), [...parts.slice(3), 'other']);
  } finally { for (const [name, own] of before) if (own === undefined) delete globalThis[name]; else globalThis[name] = own; }
});
