// Bodies by reference through the tracer as a page runs it: the document has none of their points, the library in WebAssembly is
// given the bytes that the catalogue approved, and draws the picture that the native tracer stored.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createOpticsRenderer} from '@this-rs/3d/optics';
import {catalogue, scenesUrl} from '../examples/same-picture/generate.mjs';
import {unpack} from '../examples/same-picture/witness.mjs';

const {width, height, unit, frames} = JSON.parse(readFileSync(scenesUrl, 'utf8')), tracer = JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/same-picture-tracer.json', import.meta.url), 'utf8'));
const shown = [...frames.entries()].filter(([, {scene}]) => scene.nodes.some(({asset}) => asset !== undefined)), colours = rgba => Array.from({length: rgba.length / 4 * 3}, (_, k) => rgba[4 * (k / 3 | 0) + k % 3]);

test('the WebAssembly tracer draws the assets of a catalogue as the native one does, and a revision of one', async t => {
  const wasm = await readFile(new URL('../build/optics.wasm', import.meta.url)), renderer = await createOpticsRenderer(wasm), assetCatalog = await catalogue();
  t.after(() => renderer.dispose());
  assert.ok(shown.length > 4);
  for (const [k, {name, scene, time = 0}] of shown) {
    const stored = unpack(tracer.frames[k], unit), seen = colours(renderer.render(scene, width, height, {reset: true, time, assetCatalog}));
    assert.deepEqual(renderer.unrendered(), [], name);
    assert.deepEqual(Array.from(renderer.guides().ids), stored.ids, name + ': which node each pixel sees');
    // The stored colour is a sixteenth of a byte away at most, and the one that is shown is rounded.
    assert.ok(seen.every((value, at) => Math.abs(value - Math.min(255, stored.colour[at])) <= .5 + unit), name);
  }
  // The body of another asset under the same name: the same document is another picture, and then the one of before.
  const [, {scene}] = shown[0], bytes = assetCatalog.read('painted'), next = await createAssetCatalog([{id: 'bust', sha256: createHash('sha256').update(new Uint8Array(bytes)).digest('hex'), license: 'CC0-1.0', provenance: 'asset-optics-wasm.test.mjs', bytes},
    ...['painted', 'crate'].map(id => { const {sha256, license, provenance} = assetCatalog.metadata(id); return {id, sha256, license, provenance, bytes: assetCatalog.read(id)}; })]);
  const [before, revised, back] = [assetCatalog, next, assetCatalog].map(assetCatalog => colours(renderer.render(scene, width, height, {reset: true, assetCatalog})));
  assert.deepEqual(back, before);
  assert.ok(revised.filter((value, at) => Math.abs(value - before[at]) > 8).length > 200);
  assert.throws(() => renderer.render(scene, width, height), /approved host asset catalog required/);
  // An asset that a page draws and the tracer does not, one whose slot has a picture, a metal or a name of its own, is refused by
  // name, and the tracer goes on with what it had.
  const glb = new Uint8Array(assetCatalog.read('bust')), long = new DataView(glb.buffer).getUint32(12, true), text = new TextDecoder().decode(glb.subarray(20, 20 + long)), metal = glb.slice();
  metal.set(new TextEncoder().encode(text.replace('"metallicFactor":0', '"metallicFactor":1')), 20);
  const other = await createAssetCatalog([{id: 'bust', sha256: createHash('sha256').update(metal).digest('hex'), license: 'CC0-1.0', provenance: 'asset-optics-wasm.test.mjs', bytes: metal}]), one = {...scene, nodes: scene.nodes.filter(({asset}) => asset !== 'painted')};
  assert.throws(() => renderer.render(one, width, height, {assetCatalog: other}), /unsupported GLB material/);
  assert.deepEqual(colours(renderer.render(scene, width, height, {reset: true, assetCatalog})), before);
});
