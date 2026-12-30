// Surfaces cut into clusters, from a fresh install and through public entry points only: a file by the numbers of
// docs/virtual-geometry.md, read, looked at from a camera, and drawn on a device that writes down what it is asked. Node has no
// graphics processor: what comes on a screen is for a page (web/scripts/virtual-geometry-browser.mjs).
import assert from 'node:assert/strict';
import {carriedBy, createVirtualGeometry, openPictures, readClusters, shelfOf, virtualView, type Clusters, type Lamp, type Lights, type Matter, type Pictures, type Thing, type Told, type View, type VirtualGeometry} from '@this-rs/3d/virtual-geometry';

/** One triangle in one cluster under one node: 32 words of head, 96 of nodes, 20 of a cluster, then its geometry: a vertex in two, that look up and agree with all
 * that they stand for, and which three the triangle has. */
function file(): Uint32Array {
  const up = 255 * 2 ** 24 + (1023 << 11 | 1023) * 4, geometry = [0, up, 1 << 6, up, 1 << 12, up, 0, 0, 0x020100, 0, 0, 0], words = new Uint32Array(148 + geometry.length), numbers = new Float32Array(words.buffer);
  words.set([0x53554c43, 3, 32, 1, 128, 1, 148, geometry.length]);
  numbers.set([1 / 64, 0, 0], 8); words.set([1, 1, 1, 1, 1], 11); numbers.set([.5, .5, 0, 1, .5, .5, .01], 16);
  numbers.set([.5, .5, 0], 32); numbers.set([.5, .5, .01], 36); words[39] = 2 ** 31; numbers.set([.5, .5, 0, 1], 40);
  numbers.set([.5, .5, 0], 128); numbers.set([.5, .5, .01], 132); words[140] = 2 << 7 | 7 << 14 | 7 << 19 | 1 << 24; words[141] = 127 << 24;
  words.set(geometry, 148);
  return words;
}
const surface: Clusters = readClusters(file().buffer as ArrayBuffer);
assert.deepEqual([surface.triangles, surface.clusters, surface.levels, surface.depth, surface.materials, surface.radius], [1, 1, 1, 1, 1, 1]);
assert.throws(() => readClusters(file().subarray(0, 100)), /not as long as it says/);

// A device that keeps what it was asked for, by the names of WebGPU.
Object.assign(globalThis, {GPUBufferUsage: {STORAGE: 128, COPY_DST: 8, COPY_SRC: 4, INDEX: 16, VERTEX: 32, INDIRECT: 256, UNIFORM: 64, MAP_READ: 1}, GPUMapMode: {READ: 1},
  GPUShaderStage: {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4}, GPUTextureUsage: {RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4, COPY_SRC: 1, COPY_DST: 2, STORAGE_BINDING: 8}});
const asked: string[] = [], alive = new Set<string>(), written = new Map<string, ArrayBuffer>();
const deferred: string[] = [], selected: string[] = [], variants: (number | undefined)[] = [];
let refuseCompile = '', refuseLedgerWrite = false;
const held = (label: string, size = 0) => { alive.add(label); return {label, size, destroy() { alive.delete(label); }, createView: () => ({}), mapAsync: async () => {}, getMappedRange: () => new ArrayBuffer(size)}; };
const pass = (label: string) => ({setPipeline(pipeline: {label?: string}) { if (pipeline?.label) selected.push(pipeline.label); }, setBindGroup() {}, setIndexBuffer() {}, setVertexBuffer() {}, drawIndirect() { asked.push(`${label}: by tiles`); }, dispatchWorkgroups(x: number, y = 1, z = 1) { asked.push(`${label}: ${x} × ${y}${z > 1 ? ` × ${z}` : ''}`); }, dispatchWorkgroupsIndirect() {}, drawIndexedIndirect() { asked.push(label); }, draw(corners: number) { asked.push(`${label}: ${corners}`); }, end() {}});
const encoder = {beginRenderPass: ({label}: {label: string}) => pass(label), beginComputePass: ({label}: {label: string}) => pass(label), copyBufferToBuffer() {}, copyBufferToTexture() {}, clearBuffer() {}, finish: () => ({})};
const device = {
  limits: {maxBufferSize: 2 ** 30, maxStorageBufferBindingSize: 2 ** 30},
  queue: {writeBuffer(target: {label: string}, _offset: number, data: ArrayBuffer | ArrayBufferView) {
    if (refuseLedgerWrite && target.label === 'glow static GI v2') throw new Error('injected ledger write');
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    written.set(target.label, bytes.slice().buffer);
  }, writeTexture() {}, submit(_buffers?: unknown[]) {}}, createBuffer: ({label, size}: {label: string, size: number}) => held(label ?? 'copy', size), createTexture: ({label}: {label: string}) => held(label),
  createSampler: () => ({}), createShaderModule: ({code}: {code: string}) => { assert.match(code, /@group\(0\) @binding\(0\) var<uniform> view: View;/); return {}; }, createCommandEncoder: () => encoder,
  createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createBindGroup: () => ({}), createRenderPipelineAsync: async () => ({}), createComputePipelineAsync: async () => ({}),
  createComputePipeline({label, compute}: {label: string, compute: {entryPoint: string, constants: {LAMPS?: number}}}) {
    assert.ok(compute.entryPoint);
    deferred.push(label); variants.push(compute.constants.LAMPS);
    if (label === refuseCompile) throw new Error('injected pipeline compilation');
    return {label};
  },
  createRenderPipeline({label}: {label: string}) {
    assert.fail(`unexpected synchronous render pipeline: ${label}`);
  },
};
const drawing: VirtualGeometry = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', rooms: {triangles: 1 << 12, near: 64}});
await drawing.ready();
drawing.resize(640, 360);
const slate: Matter = {baseColor: [.2, .22, .25], roughness: .7}, things: Thing[] = Array.from({length: 70}, (_, k) => ({surface: 0, rows: [1, 0, 0, k, 0, 1, 0, 0, 0, 0, 1, 0]}));
const torch: Lamp = {position: [1, 2, 1], color: [1, .8, .5], intensity: 4, distance: 6, direction: [0, -1, 0], angle: 40, penumbra: .3, radius: .02, castsShadow: true};
drawing.make([slate]); drawing.stand(things); drawing.shine([torch, {position: [0, 3, 0]}]);
const lights: Lights = {sun: [0, 1, 0, 0], sunlight: [2, 2, 2, 0], above: [.4, .5, .7, 0], below: [.2, .2, .2, 0]}, view: View = {...lights, ...virtualView({eye: [0, 1, 5], at: [0, 0, 0]}, 640, 360)};
drawing.draw(encoder, view, {});
device.queue.submit([encoder.finish()]);
// 70 things in groups of 64; what is drawn; its depths in boxes of 32 pixels, then of 1024; what was hidden; which pages of the shadows
// of a sun and a torch a pixel looks at, and what stands in their light; the light of a screen; for nobody said how it is to be
// shown, the eye of a photographer, that looks at a grid of 160 by 90; and what is shown of it with what is known from before.
assert.deepEqual(asked, ['choose: 2 × 1', 'draw', 'pyramid: 20 × 12', 'pyramid: 1 × 1', 'draw, later', 'pyramid, later: 20 × 12', 'pyramid, later: 1 × 1',
  ...['54 × 1', '192 × 1', '20 × 1', '80 × 45', '80 × 45', '64 × 1', '24 × 1', '13 × 1'].map(many => `shadow, pages: ${many}`),
  'shadow, choose: 2 × 12', 'shadow, choose: 2 × 2', 'shade: 3', ...['225 × 1', '160 × 1', '90 × 1', '1 × 1'].map(many => `eye: ${many}`), 'steady: 3']);
const before = asked.length;
drawing.draw(encoder, {...view, environment: {}}, {});
assert.ok(asked.splice(before).every(step => !step.startsWith('eye')));
// And light that goes on from what it falls on: the world around the eye, told anew; and the ways from every other one of 320 by 180 tiles,
// with what comes back along them.
const first = asked.length;
assert.deepEqual(deferred, [], 'ordinary views do not compile the bounced-light pipelines');
drawing.draw(encoder, {...view, steady: true, bounced: true, reflections: true}, {});
assert.equal(deferred.filter(name => name === 'begin_near').length, 1);
assert.equal(deferred.length, 19);
assert.equal(new Set(deferred).size, 17);
const legacyPrograms = ['begin_near', 'stand_near', 'descend_near', 'choose_near', 'leave', 'set_walks', 'follow', 'back', 'back',
  'glance', 'shine', 'shine', 'settle_cells', 'settle_guides', 'go_on_from', 'smooth_one', 'smooth_two', 'smooth_four', 'unfold'];
assert.deepEqual(deferred, legacyPrograms);
assert.equal(variants[8], 0); assert.equal(variants[11], 0);
const own = asked.splice(first).filter(step => /^near|^light/.test(step));
assert.deepEqual(own, ['near, choose: 925 × 1', 'near, choose: 2 × 1', 'near, unfold: 64 × 1', 'light, follow: 40 × 23', 'light, follow: 40 × 45', 'light, follow: 64 × 1', 'light, follow: 2048 × 1', 'light, follow: 16384 × 1',
  ...Array(4).fill('light, settle: 40 × 23')]);
const told: Told = await drawing.tell();
assert.deepEqual([told.visible, told.triangles, told.near, told.short], [[0, 0], [0, 0], 0, []]);
drawing.draw(encoder, {...view, steady: true, bounced: true, reflections: true}, {});
assert.equal(deferred.length, 19, 'the second bounced view reuses all its pipelines');
const small = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm'});
await small.ready(); small.resize(64, 64); small.stand([]);
assert.throws(() => small.draw(encoder, {...view, bounced: true}, {}), /`rooms.near` has no room/);
small.dispose();
// With a picture on it, out of a source of one's own: of twelve pages the last one is asked for at once, for it has all its small levels. It
// hangs as soon as it is here, and each frame says which others it looks at.
const shelf = shelfOf([512, 256]), pages: number[] = [], bark: Pictures = {pictures: [{...shelf, beyond: ['again', 'mirrored'], first: 0, mean: [90, 70, 50, 0]}], page(which) { pages.push(which); return new Uint8Array(new Uint32Array([256 << 16, 0, 0, 0, 0, 0]).buffer); }};
assert.deepEqual([shelf.pages.length, shelf.large, shelf.levels], [12, 3, 10]);
const dressed = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', pictures: bark, rooms: {leaves: 16}});
await dressed.ready();
dressed.resize(640, 360); dressed.stand([{surface: 0, rows: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]}]); dressed.make([{picture: 0}]);
assert.throws(() => dressed.make([{picture: 1}]), /none of number 1/);
await new Promise(done => setTimeout(done));
const until = asked.length;
dressed.draw(encoder, view, {});
assert.deepEqual([pages, asked.slice(until).filter(step => /^pictures/.test(step)), (await dressed.tell()).pictures, dressed.lost], [[11], ['pictures, hang: 5 × 1', 'pictures, hang: 6 × 6', 'pictures, ask: 20 × 12'], {hanging: 1, waiting: 0, lacking: 0, coarser: 1}, []]);
await assert.rejects(openPictures(new Uint8Array(40)), /no file of pictures/);
dressed.dispose();
// First thing has moved in the host buffer: compare the previous matrix to the last encoded frame, not the last stand.
const pose = (x: number) => things.map((thing, k) => k ? thing : {...thing, rows: [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0]});
const pair = () => { const f = new Float32Array(written.get('things')!); return [f[3], f[15]]; };
const flagWord = (bytes: ArrayBuffer | undefined) => {
  assert.ok(bytes && bytes.byteLength >= 41 * 4, 'view flags word is missing');
  const flag = new Uint32Array(bytes)[40];
  assert.ok(flag !== undefined, 'view flags word is missing');
  return flag;
};
const flags = () => flagWord(written.get('view'));
assert.throws(() => flagWord(undefined), /view flags word is missing/);
assert.throws(() => flagWord(new ArrayBuffer(40 * 4)), /view flags word is missing/);
const frame = () => { drawing.draw(encoder, view, {}); device.queue.submit([encoder.finish()]); };
// And only where something moved is it looked for which pages of the shadows it stood and stands in the light of.
const stirred = () => asked.splice(0).filter(step => ['shadow, pages: 2 × 12', 'shadow, pages: 2 × 2'].includes(step)).length;
stirred(); frame(); assert.equal(stirred(), 0);
drawing.stand(pose(1)); drawing.stand(pose(1)); assert.deepEqual(pair(), [1, 0]); frame(); assert.equal(flags() & 8, 0); assert.equal(stirred(), 2);
drawing.stand(pose(2)); drawing.stand(pose(3)); assert.deepEqual(pair(), [3, 1]); frame(); assert.equal(flags() & 8, 0);
drawing.stand(pose(4)); assert.deepEqual(pair(), [4, 3]);
assert.throws(() => drawing.stand(Array(2 ** 17 + 1).fill(things[0])), /no room/);
assert.deepEqual(pair(), [4, 3]); frame(); assert.equal(flags() & 8, 0);
frame(); assert.deepEqual(pair(), [4, 4]);
// A changed identity/list size must stay conservative, even if restored before a draw.
drawing.stand(pose(5).slice(1)); drawing.stand(pose(6)); frame(); assert.equal(flags() & 8, 8);
drawing.dispose();
// The same triangle, hanging on two bones: the file says at its end what each of them carries at rest. A thing says where they
// have it, as a scene has them, and that is told behind all things: 28 words for each, and before the first bone 28 for all of them.
const plain = file(), hangs = new Uint32Array(plain.length + 12), boxes = [.25, .5, 0, .25, .5, .01, .75, .5, 0, .25, .5, .01];
hangs.set(plain); hangs.set([2, plain.length], 24); new Float32Array(hangs.buffer).set(boxes, plain.length);
assert.deepEqual([readClusters(hangs).bones, [...readClusters(hangs).boxes].map(x => Math.round(1000 * x) / 1000)], [2, boxes]);
const put = (x: number, y: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1], arm = createVirtualGeometry(device, {surfaces: [hangs], format: 'rgba8unorm', rooms: {borne: 1 << 10, moving: 8}});
await arm.ready(); arm.resize(640, 360);
const lifted = (y: number) => { arm.stand([{surface: 0, rows: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], bones: carriedBy([put(0, 0), put(1, y)], [put(0, 0), put(-1, 0)])}]); arm.draw(encoder, view, {}); return new Float32Array(written.get('things')!); };
// In steps of the grid, 1/64: the second bone carries it as high as it has gone, and where that was a frame ago.
const bone = (all: Float32Array) => [all[28 * 3 + 7], all[28 * 3 + 19]];
lifted(0); asked.length = 0;
assert.deepEqual([bone(lifted(.5)), bone(lifted(.75))], [[32, 0], [48, 32]]);
// What moves is looked for in each frame, and its shadow is apart from that of what stands.
assert.equal(asked.filter(step => step === 'shadow, pages: 1 × 1').length >= 2, true);
arm.dispose();
// Static GI is an explicitly opt-in JS experiment; it does not yet have a declaration in VirtualGeometry.
const staticDraw = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm', rooms: {triangles: 1 << 12, near: 64}});
await staticDraw.ready(); staticDraw.resize(640, 360); staticDraw.stand([things[0]!]); staticDraw.make([slate]); staticDraw.shine([torch]);
assert.ok('enableStaticGiV2' in staticDraw && typeof staticDraw.enableStaticGiV2 === 'function');
const enableStaticGiV2 = staticDraw.enableStaticGiV2.bind(staticDraw) as (view: View, receipt: Uint32Array) => void;
const startStatic = deferred.length, fixed = {...view, whole: true, bounced: true}, receipt = new Uint32Array([1, 2, 3, 4, 5, 6, 7, 8]);
for (let k = 0; k < 40; k++) { staticDraw.draw(encoder, fixed, {}); device.queue.submit([encoder.finish()]); }
assert.deepEqual(deferred.slice(startStatic), legacyPrograms, 'static warmup is still legacy');
const oldGlow = staticDraw.buffers.glow, v2 = ['follow_v2', 'back_v2', 'back_v2', 'settle_v2'];
assert.throws(() => enableStaticGiV2({...fixed, reflections: true}, receipt), /static GI requires/);
assert.equal(deferred.length, startStatic + 19);
let startV2 = deferred.length;
refuseCompile = 'settle_v2';
assert.throws(() => enableStaticGiV2(fixed, receipt), /injected pipeline compilation/);
refuseCompile = '';
assert.deepEqual(deferred.slice(startV2), v2);
assert.equal(staticDraw.buffers.glow, oldGlow); assert.ok(!alive.has('glow static GI v2'));
selected.length = 0; staticDraw.draw(encoder, fixed, {});
assert.ok(selected.includes('follow') && !selected.some(name => name.endsWith('_v2')));
startV2 = deferred.length; refuseLedgerWrite = true;
assert.throws(() => enableStaticGiV2(fixed, receipt), /injected ledger write/);
refuseLedgerWrite = false;
assert.deepEqual(deferred.slice(startV2), v2);
assert.equal(staticDraw.buffers.glow, oldGlow); assert.ok(!alive.has('glow static GI v2'));
startV2 = deferred.length; enableStaticGiV2(fixed, receipt);
assert.deepEqual(deferred.slice(startV2), v2);
assert.deepEqual(variants.slice(startV2), [undefined, undefined, 0, undefined]);
assert.notEqual(staticDraw.buffers.glow, oldGlow); assert.ok(alive.has('glow static GI v2'));
const built = deferred.length;
for (let k = 0; k < 2; k++) {
  selected.length = 0; staticDraw.draw(encoder, fixed, {});
  assert.deepEqual(selected.filter(name => name.endsWith('_v2')), ['follow_v2', 'back_v2', 'settle_v2']);
  assert.ok(!selected.includes('follow') && !selected.includes('back'));
  assert.equal(deferred.length, built, 'enabled static GI reuses its pipelines');
}
staticDraw.dispose();
// An explicit extended photograph still uses the entire normal eye/steady schedule.
// Keep all earlier consumer assertions unchanged.
const extended = createVirtualGeometry(device, {surfaces: [file()], format: 'rgba8unorm'});
await extended.ready(); extended.resize(64, 64); extended.stand([things[0]!]); extended.make([slate]);
for (const [mode, code] of [['photograph', 6], ['photograph-hdr', 7]] as const) {
  const from = asked.length;
  extended.draw(encoder, {...view, environment: {toneMapping: mode}}, {});
  assert.equal(new Uint32Array(written.get('view')!)[70], code);
  assert.equal(asked.slice(from).filter(step => step.startsWith('eye:')).length, 4);
}
extended.dispose();
assert.deepEqual([...alive].filter(label => label !== 'copy'), [], 'nothing is kept');
console.log('Virtual geometry consumer: a file was read, and a frame of 70 things in the light of a sun and a torch was asked of a device in ' + first + ' steps, and ' + own.length + ' more for light that goes on; a picture was hung, and a bone carried what hangs on it.');
