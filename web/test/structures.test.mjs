import assert from 'node:assert/strict';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {beamCheck, columnCheck, G, pinShearCheck, shearCheck} from '@this-rs/3d/structures';

// Values copied from obrain-demo/app/world/matter.js.
const oak = {rho: 700, compression: 50, flexion: 80, E: 11};
const iron = {rho: 7870, compression: 250, flexion: 300, E: 200};
const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * tolerance, `${actual} != ${expected}`);

test('a slender post buckles at the Euler load', () => {
  const side = .1, height = 3, euler = Math.PI ** 2 * 11e9 * (side ** 4 / 12) / height ** 2;
  const check = columnCheck(oak, [side, height], 0);
  assert.equal(check.mode, 'buckling');
  close(check.limit, euler);
  close(check.limit, 100524.6, 1e-5);
  assert.equal(columnCheck(oak, [side, height], euler / G * .999).ok, true);
  assert.equal(columnCheck(oak, [side, height], euler / G * 1.001).ok, false);
  // Doubling the height quarters the load; doubling the side multiplies it by 16.
  close(columnCheck(oak, [side, 6], 0).limit, euler / 4);
  close(columnCheck(oak, [side * 2, height], 0).limit, euler * 16);
});

test('a stocky post crushes before it buckles', () => {
  const check = columnCheck(oak, [.2, .5], 1000);
  assert.equal(check.mode, 'crushing');
  close(check.limit, 50e6 * .04);
  close(check.force, 1000 * G);
  assert.equal(columnCheck({}, [.2, .5], 1).ok, false);
});

test('beam bending is M c / I with self weight and a central load', () => {
  const span = 3, width = .2, height = .1, load = 80;
  const weight = 700 * span * width * height * G;
  const moment = weight * span / 8 + load * G * span / 4;
  const stress = moment * (height / 2) / (width * height ** 3 / 12) / 1e6;
  const check = beamCheck(oak, [span, width, height], load);
  close(check.stress, stress);
  assert.deepEqual([check.ok, check.strength], [true, 80]);
  assert.equal(beamCheck(oak, [span, width, height], 1e5).ok, false);
});

test('beam shear is 3V/2A and a pin shears over its planes', () => {
  // Strengths below are test inputs, not material data.
  const material = {rho: 700, shear: 8};
  const check = shearCheck(material, [2, .1, .2], 100);
  close(check.force, (700 * 2 * .1 * .2 + 100) * G / 2);
  close(check.stress, 1.5 * check.force / .02 / 1e6);
  assert.equal(shearCheck(material, [2, .1, .2], 1e6).ok, false);
  const single = pinShearCheck(material, .01, 500);
  close(single.stress, 500 / (Math.PI * .005 ** 2) / 1e6);
  close(pinShearCheck(material, .01, 500, 2).stress, single.stress / 2);
  assert.throws(() => shearCheck(oak, [2, .1, .2]), TypeError);
  assert.throws(() => pinShearCheck(material, .01, 500, 3), RangeError);
});

test('invalid dimensions and loads are rejected', () => {
  assert.throws(() => columnCheck(oak, [0, 1], 1), TypeError);
  assert.throws(() => columnCheck(oak, [.1, 1], -1), TypeError);
  assert.throws(() => beamCheck(iron, [1, .1, NaN]), TypeError);
});

const reference = process.env.THIS_3D_REFERENCE_LAWS;
test('ported checks equal the reference laws.js', {skip: !reference && 'set THIS_3D_REFERENCE_LAWS'}, async () => {
  const laws = await import(pathToFileURL(path.resolve(reference)));
  const {SUBSTANCES} = await import(pathToFileURL(path.resolve(path.dirname(reference), 'matter.js')));
  assert.equal(laws.G, G);
  const modes = {'écrasement': 'crushing', flambement: 'buckling'};
  let compared = 0;
  for (const [name, material] of Object.entries(SUBSTANCES))
    for (const load of [0, 80, 5000, 1e6])
      for (const [length, side] of [[.5, .2], [3, .1], [6, .05]]) {
        assert.deepEqual(columnCheck(material, [side, length], load),
          (({mode, ...rest}) => ({...rest, mode: modes[mode]}))(laws.columnCheck(name, [side, length], load)));
        assert.deepEqual(beamCheck(material, [length, side, side], load), laws.beamCheck(name, [length, side, side], load));
        compared += 2;
      }
  assert.equal(compared, Object.keys(SUBSTANCES).length * 24);
});
