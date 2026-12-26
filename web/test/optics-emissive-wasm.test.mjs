// Light from glowing surfaces as a page gets it: the tracer in WebAssembly draws the pictures that the native one stored, and
// refuses what the mode does not count.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createOpticsRenderer} from '@this-rs/3d/optics';

const fixture = name => readFile(new URL('../../crates/optics/tests/fixtures/' + name, import.meta.url));
const width = 96, height = 54, rays = width * height * 64;
const colours = rgba => Uint8Array.from({length: rgba.length / 4 * 3}, (_, k) => rgba[4 * (k / 3 | 0) + k % 3]);
const panels = {quality: 64, maxSecondaryRays: 4 * rays, area: true}, hemisphere = {quality: 64, maxSecondaryRays: rays};

async function hall(t) {
  const renderer = await createOpticsRenderer(await readFile(new URL('../build/optics.wasm', import.meta.url)));
  t.after(() => renderer.dispose());
  return [renderer, JSON.parse(await fixture('glowing-hall.json'))];
}

test('a page draws the light of glowing surfaces as the native tracer does', async t => {
  const [renderer, scene] = await hall(t);
  for (const [name, emissive, level, share] of [['panels', panels, 0, 0], ['hemisphere', hemisphere, 1, .001]]) {
    const stored = await fixture('glowing-hall-' + name + '.rgb'), began = performance.now();
    const seen = colours(renderer.render(scene, width, height, {emissive}));
    const took = performance.now() - began;
    assert.deepEqual(renderer.unrendered(), [], name);
    let apart = 0, most = 0;
    for (let at = 0; at < seen.length; at++) if (seen[at] !== stored[at]) { apart++; most = Math.max(most, Math.abs(seen[at] - stored[at])); }
    assert.equal(seen.length, stored.length, name);
    assert.ok(most <= level && apart <= share * seen.length, `${name}: ${apart} values differ, by ${most} at most`);
    t.diagnostic(`${name}: ${took.toFixed(0)} ms under WebAssembly, ${apart} of ${seen.length} values apart from native, by ${most} at most`);
  }
});

test('the mode is asked for, takes no history, and refuses what it cannot count', async t => {
  const [renderer, scene] = await hall(t);
  const floor = picture => picture.subarray(picture.length * 3 / 4).reduce((sum, value, at) => at % 4 === 3 ? sum : sum + value, 0);
  const plain = renderer.render(scene, width, height, {reset: true});
  assert.equal(floor(plain), 0);
  assert.ok(floor(renderer.render(scene, width, height, {emissive: panels})) > 100_000);
  // And the picture that does not ask is the one of before.
  assert.deepEqual(renderer.render(scene, width, height, {reset: true}), plain);
  const refuses = (options, why) => assert.throws(() => renderer.render(scene, width, height, options), why);
  refuses({emissive: panels, historyWeight: .5}, /takes no history/);
  refuses({emissive: {...panels, quality: 48}}, /Invalid optics emissive/);
  refuses({emissive: {...panels, maxSecondaryRays: 16_777_217}}, /Invalid optics emissive/);
  refuses({emissive: {...panels, bounces: 2}}, /Invalid optics emissive/);
  refuses({emissive: true}, /Invalid optics emissive/);
  refuses({emissive: {...panels, maxSecondaryRays: 4 * rays - 1}}, /budget exceeded/);
  refuses({emissive: {...hemisphere, maxSecondaryRays: rays - 1}}, /budget exceeded/);
  const shiny = {...scene, materials: scene.materials.map(m => m.id === 'white' ? {...m, metallic: 1} : m)};
  assert.throws(() => renderer.render(shiny, width, height, {emissive: panels}), /opaque rough uncoated dielectric/);
});
