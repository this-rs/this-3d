// The film reference through the tracer as a browser runs it: the Rust library compiled to WebAssembly, which is
// what a Leptos SceneView draws in its Rust mode. The image must be the one the native tracer stored.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createOpticsRenderer} from '@this-rs/3d/optics';
import {scenesUrl, tracerUrl} from '../examples/film-optics/generate.mjs';
import * as light from '../examples/liquid-light/generate.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';

const bytes = await readFile(new URL('../build/optics.wasm', import.meta.url));

test('the WebAssembly tracer draws the film as the native tracer stored it: same pixels, same depth, same colour', async t => {
  const scenes = JSON.parse(readFileSync(scenesUrl, 'utf8')), stored = JSON.parse(readFileSync(tracerUrl, 'utf8'));
  const {width, height, depthUnit, colourUnit} = stored;
  const renderer = await createOpticsRenderer(bytes);
  t.after(() => renderer.dispose());
  for (const [index, frame] of scenes.frames.entries()) {
    renderer.render(frame.scene, width, height, {reset: true});
    assert.deepEqual(renderer.unrendered(), [], frame.name + ': the tracer draws all it was asked');
    const guides = renderer.guides(), image = stored.frames[index];
    assert.deepEqual(Array.from(guides.ids), image.ids, frame.name + ': which node each pixel sees');
    let depth = 0, colour = 0, film = 0;
    for (let at = 0; at < width * height; at++) {
      if (image.ids[at] === 3) film++;
      // One stored unit of slack: a micrometre of depth, a hundred-thousandth of colour.
      if (Math.abs(guides.depth[at] / depthUnit - image.depth[at]) > 1.5) depth++;
      for (let k = 0; k < 3; k++) if (Math.abs(guides.color[3 * at + k] / colourUnit - image.colour[3 * at + k]) > 1.5) colour++;
    }
    assert.ok(film > 1500, frame.name + ': the film fills ' + film + ' pixels');
    assert.deepEqual([depth, colour], [0, 0], frame.name + ': depth and colour values that differ from the native image');
    // The probes read the closed form the fixture carries, here too.
    for (const probe of frame.probes) {
      const at = probe.pixel[1] * width + probe.pixel[0];
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(guides.color[3 * at + k] - probe.colour[k]) < 2e-4, `${frame.name}, ${probe.name}, channel ${k}`);
    }
  }
});

test('the WebAssembly tracer looks through the same facets and gathers the same light as the native one', async t => {
  const frames = whole(JSON.parse(readFileSync(light.scenesUrl, 'utf8'))), stored = JSON.parse(readFileSync(light.tracerUrl, 'utf8'));
  const unpack = (text, digits) => Array.from({length: text.length / digits}, (_, k) => parseInt(text.slice(k * digits, (k + 1) * digits), 16));
  const renderer = await createOpticsRenderer(bytes);
  t.after(() => renderer.dispose());
  for (const [index, {name, scene, width, height}] of frames.entries()) {
    renderer.render(scene, width, height, {reset: true});
    assert.deepEqual(renderer.unrendered(), [], name);
    const guides = renderer.guides(), image = stored.frames[index], colour = unpack(image.colour, 4);
    assert.deepEqual(Array.from(guides.ids), unpack(image.ids, 2), name + ': which node each pixel sees');
    const off = colour.filter((value, k) => Math.abs(Math.min(guides.color[k] / stored.colourUnit, 65535) - value) > 1.5).length;
    assert.equal(off, 0, `${name}: ${off} colour values of ${colour.length} differ from the native image`);
  }
});
