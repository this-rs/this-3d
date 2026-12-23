import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
import {effectCases, glassFrame, interior, kindsFrame, litFrames, litOracle, linearToSrgb, matterFrames, settled, srgbToLinear} from '../examples/render-contract/lit.mjs';
import {matterText, matterUrl, scenesText, scenesUrl, tracerUrl} from '../examples/render-contract/lit-generate.mjs';
import {arriving, matter, summed} from '../examples/render-contract/law.mjs';
import {absent, finishes} from '../examples/render-contract/finishes.mjs';
import {FOG_MODES, POST_EFFECTS, SKY_MODES, TONE_MAPPINGS} from '../src/scene-environment-schema.js';

const stored = JSON.parse(readFileSync(tracerUrl, 'utf8')), {width, height, depthUnit, colourUnit} = stored;
// Colour within two ten-thousandths, depth within twenty micrometres: the stored units and their rounding.
const COLOUR = 2e-4, DEPTH = 2e-5;

/** The tracer's stored image against an oracle, each measure on its own. */
function compare(frame, oracle) {
  const inside = interior(oracle.ids, width, height);
  const report = {silhouette: 0, offEdge: 0, depth: 0, colour: 0, worstDepth: 0, worstColour: 0, judged: 0};
  for (let index = 0; index < width * height; index++) {
    if (frame.ids[index] !== oracle.ids[index]) { report.silhouette++; if (inside[index]) report.offEdge++; continue; }
    if (!inside[index] || !oracle.ids[index] || !oracle.rgb[index]) continue;
    report.judged++;
    const depth = Math.abs(frame.depth[index] * depthUnit - oracle.depth[index]);
    report.worstDepth = Math.max(report.worstDepth, depth);
    if (depth > DEPTH) report.depth++;
    let worst = 0;
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(frame.colour[3 * index + k] * colourUnit - oracle.rgb[index][k]));
    report.worstColour = Math.max(report.worstColour, worst);
    if (worst > COLOUR) report.colour++;
  }
  return report;
}

test('the stored scenes are the ones the generator writes, and two different frames',()=>{
  equal(readFileSync(scenesUrl, 'utf8'), scenesText(), 'run node web/examples/render-contract/lit-generate.mjs');
  equal(readFileSync(matterUrl, 'utf8'), matterText(), 'run node web/examples/render-contract/lit-generate.mjs');
  const frames = litFrames();
  deepEqual([...frames, kindsFrame(), glassFrame()].map(frame => frame.name), stored.frames.map(frame => frame.name));
  for (const {scene} of [...matterFrames(), kindsFrame(), glassFrame()]) validateSceneV2(scene);
  for (const {scene} of frames) {
    validateSceneV2(scene);
    ok(scene.effects === undefined && scene.environment === undefined && scene.post === undefined, 'a scene without effects');
    ok(scene.lights.every(light => !light.castsShadow) && scene.materials.every(material => material.roughness === 1));
  }
  ok(JSON.stringify(frames[0].scene.camera) !== JSON.stringify(frames[1].scene.camera));
});

test('the tracer agrees with the closed form: silhouette, depth and linear colour, each with its own threshold',t=>{
  const frames = litFrames(), rows = [];
  stored.frames.slice(0, frames.length).forEach((frame, index) => {
    const oracle = litOracle(frames[index].scene, width, height), report = compare(frame, oracle);
    rows.push({frame: frame.name, ...report});
    // A pixel on another node must sit on a silhouette, and at most two do.
    ok(report.silhouette <= 2 && report.offEdge === 0, JSON.stringify(report));
    equal(report.depth, 0, `depth: worst ${report.worstDepth} m`);
    equal(report.colour, 0, `colour: worst ${report.worstColour}`);
    ok(report.judged > 400, 'every node has interior pixels that are judged');
    // The three nodes are all seen, lit and of different colours.
    const seen = new Set(frame.ids);
    ok([1, 2, 3].every(id => seen.has(id)));
  });
  // The ball is judged as an exact sphere on both sides: shaded, not flat.
  const ball = stored.frames[0].ids.map((id, index) => id === 3 ? stored.frames[0].colour[3 * index + 2] : null).filter(value => value !== null);
  ok(Math.max(...ball) - Math.min(...ball) > 1000, 'the ball has a shading gradient');
  t.diagnostic(JSON.stringify(rows));
});

test('a wrong transfer, a missing π, a base colour read as sRGB or a reversed light is seen in colour alone',()=>{
  const frames = litFrames();
  for (const mutate of [{gamma: true}, {noPi: true}, {albedoAsSrgb: true}, {lightReversed: true}]) {
    const report = compare(stored.frames[1], litOracle(frames[1].scene, width, height, mutate));
    ok(report.colour > report.judged * .9, `${JSON.stringify(mutate)}: ${report.colour} of ${report.judged} pixels out of the colour threshold`);
    // Geometry is untouched: only the colour measure objects.
    equal(report.depth, 0);ok(report.silhouette <= 2);
  }
  // The other frame's image fails on silhouette and depth as well.
  const other = compare(stored.frames[0], litOracle(frames[1].scene, width, height));
  ok(other.silhouette > 100 && other.offEdge > 20, JSON.stringify(other));
  // The transfer functions used by the browser check are inverses on the byte grid.
  for (const byte of [0, 1, 10, 11, 128, 254, 255]) ok(Math.abs(linearToSrgb(srgbToLinear(byte)) - byte) < 1e-9);
});

test('the law by hand: a white furnace, a mirror angle, no interface at all, and a lamp that falls off',()=>{
  // Light from everywhere, summed over the hemisphere: a white metal gives back all of it, whatever its roughness.
  const around = (material, cosine, steps = 200) => {
    const eye = [Math.sqrt(1 - cosine * cosine), cosine, 0], surface = matter(material, [0, 1, 0], eye);
    let sum = 0;
    for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
      const c = (i + .5) / steps, s = Math.sqrt(1 - c * c), turn = 2 * Math.PI * (j + .5) / steps;
      sum += surface.towards([s * Math.cos(turn), c, s * Math.sin(turn)])[0] * c * 2 * Math.PI / steps ** 2;
    }
    return {sum, around: surface.around[0] * Math.PI};
  };
  for (const roughness of [.35, .6, .9]) for (const cosine of [.3, .7, 1]) {
    // Head-on is beyond the last step of the table, as in Three: a hundredth is missing there.
    const {sum} = around({metallic: 1, roughness}, cosine);
    ok(Math.abs(sum - 1) < (cosine === 1 ? .013 : .01), `roughness ${roughness}, cosine ${cosine}: ${sum}`);
  }
  // An index of 1 is no interface: seen and lit head-on, Lambert's law and nothing else.
  const plain = matter({baseColor: [.5, .5, .5], roughness: 1, ior: 1}, [0, 1, 0], [0, 1, 0]);
  ok(Math.abs(plain.towards([0, 1, 0])[0] - .5 / Math.PI) < 1e-12 && Math.abs(plain.around[0] - .5 / Math.PI) < 1e-4);
  // At the mirror angle: D = 1/(pi a²), V = 1/(4 cos √(a² + (1-a²) cos²)).
  const c = .8, a2 = .4 ** 4, mirror = matter({baseColor: [.9, .9, .9], metallic: 1, roughness: .4}, [0, 1, 0], [.6, c, 0]).towards([-.6, c, 0])[0];
  const {whole} = summed(.4, c, 512, 128), expected = (.9 + .1 * (1 - c) ** 5) * (1 + .9 * (1 / whole - 1)) / (Math.PI * a2 * 4 * c * Math.sqrt(a2 + (1 - a2) * c * c));
  ok(Math.abs(mirror / expected - 1) < 1e-3, `${mirror} for ${expected}`);
  // Twice as far, a quarter; at its reach, nothing; and never brighter than at 10 cm.
  const lamp = {kind: 'point', position: [0, 0, 0], intensity: 8}, power = (light, z) => arriving(light, [0, 0, z])?.power[0] ?? 0;
  deepEqual([power(lamp, 1), power(lamp, 2), power(lamp, 4), power(lamp, .01)], [8, 2, .5, 800]);
  deepEqual([power({...lamp, distance: 4}, 4), power({...lamp, distance: 4}, 2)], [0, 2 * (1 - 1 / 16) ** 2]);
  // A spot is whole inside, nothing outside, and at half way of its edge, one half.
  const spot = {kind: 'spot', position: [0, 0, 0], direction: [0, 0, 1], angle: 30, penumbra: .5, intensity: 1, decay: 0}, at = degrees => arriving(spot, [Math.sin(degrees * Math.PI / 180), 0, Math.cos(degrees * Math.PI / 180)])?.power[0] ?? 0;
  const half = Math.acos((Math.cos(15 * Math.PI / 180) + Math.cos(30 * Math.PI / 180)) / 2) * 180 / Math.PI;
  deepEqual([at(14.9), at(30.1)], [1, 0]);ok(Math.abs(at(half) - .5) < 1e-9);
});

test('a term of the law left out, or a light that forgets its shadow, its distance or its edge, is far from the stored reference',()=>{
  const reference = JSON.parse(readFileSync(matterUrl, 'utf8'));
  const off = (name, mutate) => {
    const {scene, points, colour} = reference.frames.find(frame => frame.name === name), oracle = litOracle(scene, width, height, mutate, {mirror: true, pixels: true});
    return points.filter((index, at) => [0, 1, 2].some(k => Math.abs(oracle.rgb[index][k] - colour[3 * at + k] * colourUnit) > 1e-3 + .01 * oracle.rgb[index][k])).length;
  };
  for (const {name} of reference.frames) equal(off(name, {}), 0, name);
  for (const [name, mutate, least] of [['slag', {noAgain: true}, 50], ['dense', {noFresnel: true}, 200], ['iron', {sharper: true}, 40], ['point', {noDecay: true}, 200], ['spot', {hardEdge: true}, 30], ['shadow', {noShadow: true}, 10], ['tin', {lightReversed: true}, 60]])
    ok(off(name, mutate) >= least, `${name} ${JSON.stringify(mutate)}: ${off(name, mutate)} points`);
  // The reference is taken away from the edge of the shadow, on both sides of it.
  const {scene, points} = reference.frames.find(frame => frame.name === 'shadow'), oracle = litOracle(scene, width, height), good = settled(oracle, width, height);
  ok(points.every(index => good[index]));
  const inShade = points.filter(index => !oracle.lit[index] && oracle.ids[index] === 1).length;
  ok(inShade >= 10 && points.length - inShade > 200, inShade + ' points of the wall in the shadow');
});

test('each effect kind has its own fixture over the same base scene, drawn headlessly, and a disabled one is admitted too',()=>{
  const {base, cases, seconds} = effectCases();
  validateSceneV2(base);
  ok(seconds > 0 && base.effects === undefined);
  deepEqual(cases.map(item => item.kind).sort(), ['billboards', 'decals', 'glow', 'particles', 'trails', 'volume', 'water']);
  for (const {kind, effect} of cases) {
    equal(effect.kind, kind);
    for (const enabled of [true, false]) {
      const scene = {...base, effects: [{...effect, enabled}]};
      validateSceneV2(scene);
      const built = buildSceneV2(scene);
      equal(built.effects.objects.size, 1, kind);
      built.dispose();
    }
  }
});

test('every finish of the format has a scene of its own, and what the format does not have is refused, not ignored',()=>{
  const list = finishes(), used = new Set();
  for (const {name, scene} of list) {
    validateSceneV2(scene);
    ok(scene.environment || scene.post, name);
    for (const key of Object.keys(scene.post ?? {})) used.add(key);
    const {toneMapping, fog, sky, environmentLighting} = scene.environment ?? {};
    for (const [kind, value] of [['tone', toneMapping], ['fog', fog?.mode], ['sky', sky && (sky.mode ?? 'gradient')], ['light', environmentLighting?.source]]) if (value) used.add(kind + ' ' + value);
  }
  for (const effect of POST_EFFECTS) ok(used.has(effect), effect);
  for (const tone of TONE_MAPPINGS) ok(tone === 'none' || used.has('tone ' + tone), tone);
  // Two more fogs are drawn as the dense one: said in docs/scene-environment.md. A sky by formula is held against Three's own
  // and against the tracer's in examples/same-picture.
  deepEqual(FOG_MODES.filter(mode => mode !== 'none' && !used.has('fog ' + mode)), ['exp', 'height']);
  deepEqual(SKY_MODES.filter(mode => !used.has('sky ' + mode)), ['procedural']);
  const {base} = effectCases();
  ok(absent.length >= 8);
  for (const extra of absent) throws(() => validateSceneV2({...base, ...extra}), TypeError, JSON.stringify(extra));
});
