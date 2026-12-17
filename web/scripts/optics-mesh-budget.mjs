// Mesh budget of the optics tracer under WebAssembly, on the reference scene
// of crates/optics/tests/support/mesh_reference.rs (about 38 000 traced
// triangles). The native example supplies the scene text and its digest, so
// both targets trace the same bytes:
//
//   bash wasm/build.sh --optics && node web/scripts/optics-mesh-budget.mjs
//
// Fails when the 320x180 WebAssembly image differs from the native one, or
// when a time exceeds four times its target.
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createOpticsRenderer} from '../src/optics.js';

const root = resolve(import.meta.dirname, '../..');
const native = (...args) => execFileSync('cargo',
  ['run', '--locked', '--release', '--quiet', '-p', 'this-3d-optics', '--example', 'mesh_reference', '--', ...args],
  {cwd: root, encoding: 'utf8', maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'inherit']});
const source = native('scene');
const expected = BigInt(native('digest', '320', '180').trim());
const wasm = await readFile(process.argv[2] ?? resolve(root, 'web/build/optics.wasm'));

// Milliseconds. Targets are for the raw module; the test fails beyond 4x.
const TARGET = {first: 30, later: 5, small: 130, large: 1800};

function fnv1a(bytes) {
  // 64-bit FNV-1a in two 32-bit halves: no BigInt in the loop.
  let hi = 0xcbf29ce4, lo = 0x84222325;
  for (const b of bytes) {
    lo ^= b;
    const low = Math.imul(lo, 0x1b3) >>> 0;
    const carry = Math.floor((lo >>> 0) * 0x1b3 / 4294967296);
    hi = (Math.imul(hi, 0x1b3) + ((lo << 8) >>> 0) + carry) >>> 0;
    lo = low;
  }
  return (BigInt(hi) << 32n) | BigInt(lo);
}
function best(runs, work) {
  let least = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    work();
    least = Math.min(least, performance.now() - start);
  }
  return least;
}

// The raw ABI: what the tracer costs, without the JS schema or JSON.stringify.
const bytes = new TextEncoder().encode(source);
const instantiate = async () => (await WebAssembly.instantiate(wasm)).instance.exports;
function frame(api, width, height) {
  const input = api.optics_input(bytes.length);
  new Uint8Array(api.memory.buffer, input, bytes.length).set(bytes);
  const pixels = api.optics_render(width, height, 0, 1);
  if (!pixels) throw new Error('optics render failed');
  return new Uint8Array(api.memory.buffer, pixels, 4 * width * height);
}
const cold = [];
for (let i = 0; i < 5; i++) {
  const api = await instantiate();
  cold.push(best(1, () => frame(api, 1, 1)));
}
const api = await instantiate();
frame(api, 1, 1);
const digest = fnv1a(frame(api, 320, 180));
if (digest !== expected)
  throw new Error(`WASM mesh image differs from native: ${digest} vs ${expected}`);
const time = {
  first: Math.min(...cold),
  later: best(9, () => frame(api, 1, 1)),
  small: best(9, () => frame(api, 320, 180)),
  large: best(3, () => frame(api, 1280, 720)),
};

// The public entry point adds validation and serialization of the document.
const renderer = await createOpticsRenderer(wasm);
const document = JSON.parse(source);
renderer.render(document, 1, 1);
const host = {
  later: best(9, () => renderer.render(document, 1, 1, {reset: true})),
  small: best(9, () => renderer.render(document, 320, 180, {reset: true})),
};
if (renderer.unrendered().length) throw new Error('The reference scene must be fully rendered');
renderer.dispose();

const ms = x => x.toFixed(2) + ' ms';
console.log(`WASM mesh budget (${process.arch}, Node ${process.versions.node}), ${bytes.length} bytes of scene, digest ${digest} identical to native
first frame at 1x1 (parse + build) ${ms(time.first)} (target ${TARGET.first} ms)
later frame at 1x1 (parse, hierarchies reused) ${ms(time.later)} (target ${TARGET.later} ms)
320x180 frame ${ms(time.small)} (target ${TARGET.small} ms), 1280x720 frame ${ms(time.large)} (target ${TARGET.large} ms)
through createOpticsRenderer (schema + JSON): 1x1 ${ms(host.later)}, 320x180 ${ms(host.small)}`);
for (const [name, target] of Object.entries(TARGET))
  if (time[name] > 4 * target) throw new Error(`WASM mesh ${name} took ${ms(time[name])}, over 4 x ${target} ms`);
