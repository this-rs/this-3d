import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
import {effectCases, interior, litFrames, litOracle, linearToSrgb, srgbToLinear} from '../examples/render-contract/lit.mjs';
import {scenesText, scenesUrl, tracerUrl} from '../examples/render-contract/lit-generate.mjs';

const stored = JSON.parse(readFileSync(tracerUrl, 'utf8')), {width, height, depthUnit, colourUnit} = stored;
// Colour within three ten-thousandths, depth within twenty micrometres: the stored units and their rounding.
const COLOUR = 3e-4, DEPTH = 2e-5;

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
  const frames = litFrames();
  deepEqual(frames.map(frame => frame.name), stored.frames.map(frame => frame.name));
  for (const {scene} of frames) {
    validateSceneV2(scene);
    ok(scene.effects === undefined && scene.environment === undefined && scene.post === undefined, 'a scene without effects');
    ok(scene.lights.every(light => !light.castsShadow) && scene.materials.every(material => material.roughness === 1));
  }
  ok(JSON.stringify(frames[0].scene.camera) !== JSON.stringify(frames[1].scene.camera));
});

test('the tracer agrees with the closed form: silhouette, depth and linear colour, each with its own threshold',t=>{
  const frames = litFrames(), rows = [];
  stored.frames.forEach((frame, index) => {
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
