import assert from 'node:assert/strict';
import test from 'node:test';
import {FINISH_PROGRAMS, TONES, finishSteps, needsDepth, postPlan, tickOf} from '../src/finish.js';
import {POST_EFFECTS, TONE_MAPPINGS} from '../src/scene-environment-schema.js';

const size = {width: 101, height: 60, eye: [.1, 50, .002, 0]}, names = steps => steps.map(({program}) => program), told = step => Object.fromEntries(step.told.map(([name, value]) => [name, value]));

test('each finish is a pass over what the one before left, in the order of the format, and the last one is on the canvas', () => {
  assert.deepEqual([postPlan(undefined), postPlan({}), postPlan({grain: {}, ssao: {}})], [[], [], ['ssao', 'grain']]);
  assert.deepEqual([{}, {bloom: {}}, {ssao: {}}, {dof: {}}, undefined].map(needsDepth), [false, false, true, true, false]);
  const all = finishSteps(Object.fromEntries(POST_EFFECTS.map(name => [name, {}])), size);
  assert.deepEqual(names(all), ['occluded', 'shaded', 'focused', 'bright', ...Array(10).fill('spread'), 'glows', 'trailed', 'shown', 'finished']);
  // Whatever is read was written before, but for the picture, how far it is, and what the picture before left.
  const written = new Set(['light', 'deep', 'was']);
  for (const [k, {reads, writes}] of all.entries()) {
    for (const from of Object.values(reads)) assert.ok(written.has(from), `${from} is there for pass ${k}`);
    assert.equal(writes === null, k === all.length - 1);
    assert.ok(!written.has(writes), 'nothing is written over'); written.add(writes);
  }
  // The light goes from the one to the other.
  assert.deepEqual(all.filter(({program}) => !['occluded', 'bright', 'spread'].includes(program)).map(({reads: {fnLight}, writes}) => [fnLight, writes]), [['light', 'shaded'], ['shaded', 'focused'], ['focused', 'glows'], ['glows', 'trail'], ['trail', 'shown'], ['shown', null]]);
  for (const name of POST_EFFECTS) assert.equal(finishSteps({[name]: {}}, size).at(-1).writes, null, name);
  assert.deepEqual(names(finishSteps({bloom: {}}, size)).at(-1), 'shown');
});

test('each is told what the document says of it, or what is usual', () => {
  const only = (post, more) => finishSteps(post, {...size, ...more});
  assert.deepEqual(told(only({ssao: {}})[0]), {fnEye: size.eye, fnRadius: .25, fnSamples: 16});
  assert.deepEqual(told(only({ssao: {radius: 2, intensity: 3, samples: 40}})[1]), {fnEye: size.eye, fnRadius: 2, fnStrength: 3});
  assert.deepEqual([told(only({dof: {}})[0]).fnFocus, told(only({dof: {focus: 3, aperture: .01, maxBlur: .05}})[0]).fnFocus], [[10, .0002, .01], [3, .01, .05]]);
  assert.deepEqual([only({motionBlur: {}}), only({motionBlur: {strength: 1}})].map(([trail]) => told(trail).fnStrength), [.45, .9]);
  const bloom = only({bloom: {strength: 2, radius: .1, threshold: .5}});
  assert.equal(told(bloom[0]).fnFrom, .5); assert.deepEqual(told(bloom.at(-2)), {fnStrength: 2, fnRadius: .1});
  // Five sizes, each half of the one before, of which the odd one is rounded up.
  assert.deepEqual(bloom.filter(({program}) => program === 'spread').map(({size}) => size.join()), ['51,30', '26,15', '13,8', '7,4', '4,2'].flatMap(one => [one, one]));
  assert.deepEqual([told(bloom[1]).fnStep, told(bloom[2]).fnStep, told(bloom[2]).fnReach], [[1 / 51, 0], [0, 1 / 30], 6]);
  assert.deepEqual(bloom.at(-2).reads, {fnLight: 'light', fnSpread0: 'up0', fnSpread1: 'up1', fnSpread2: 'up2', fnSpread3: 'up3', fnSpread4: 'up4'});
  assert.deepEqual(told(only({grain: {}}, {tone: 'aces', exposure: 2, seconds: 3.5})[0]), {fnTone: 3, fnExposure: 2});
  const near = (list, right) => assert.ok(list.length === right.length && list.every((v, k) => Math.abs(v - right[k]) < 1e-4), `${list} for ${right}`);
  const last = told(only({grading: {temperature: .5, tint: -.4, brightness: .1, contrast: 1.2, saturation: .3}, outline: {width: 3, color: '#336699'}}).at(-1));
  near(last.fnShift, [.15, .08, .05]); near(last.fnOutline, [.2, .4, .6, 3]);
  assert.deepEqual([last.fnContrast, last.fnSaturation, last.fnDim, last.fnGrain], [1.2, .3, 0, 0]);
  // A colour as light, for the screen that shows it.
  near(told(only({outline: {color: [.5, 0, 1]}}).at(-1)).fnOutline, [.7354, 0, 1, 1]);
  const plain = told(only({vignette: {}, grain: {}}, {seconds: -.25}).at(-1));
  assert.deepEqual([plain.fnOutline[3], plain.fnDim, plain.fnGrain, plain.fnTick], [0, .4, .08, 180]);
  // The moments of a grain come back every second, the same however it is counted.
  assert.deepEqual([0, 1 / 240, 1, 7.5, .1 + .2, .3].map(tickOf), [0, 1, 0, 120, 72, 72]);
  assert.deepEqual(TONES, TONE_MAPPINGS);
});

test('what the shader of a pass asks is what it is told', () => {
  const all = [...finishSteps(Object.fromEntries(POST_EFFECTS.map(name => [name, {}])), size)], seen = new Set();
  for (const {program, reads, told} of all) {
    if (seen.has(program)) continue;
    seen.add(program);
    const text = FINISH_PROGRAMS[program], asked = [...text.matchAll(/uniform (?:highp )?\w+ ([^;]+);/g)].flatMap(([, names]) => names.split(',').map(name => name.trim()));
    assert.deepEqual(asked.sort(), [...Object.keys(reads), ...told.map(([name]) => name)].sort(), program);
    assert.ok(!text.includes('${') && text.split('{').length === text.split('}').length && text.split('(').length === text.split(')').length, program);
  }
  assert.deepEqual([...seen].sort(), Object.keys(FINISH_PROGRAMS).sort());
});
