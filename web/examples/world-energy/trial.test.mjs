import assert from 'node:assert/strict';
import test from 'node:test';
import {DENSITY, makeSphereTrial, RADIUS} from './trial.mjs';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (tol ${tol})`);
const theoreticalMass = 4 * Math.PI * RADIUS ** 3 / 3 * DENSITY;

test('true World free flight: mass and trajectory agree with independent formulas', async (t) => {
  const trial = await makeSphereTrial();
  t.after(() => trial.dispose());
  const first = trial.sample();
  near(first.mass, theoreticalMass, 1e-6);
  near(first.gravityPotentialJ, theoreticalMass * 9.81 * 8, 1e-4);
  let worstResidual = 0;
  for (let i = 0; i < 24; i++) {
    const e = trial.step();
    assert.deepEqual(e.unknown, []);
    assert.deepEqual([e.fromTick, e.toTick], [i, i + 1]);
    assert.equal(e.hostForceWorkJ, 0);
    worstResidual = Math.max(worstResidual, Math.abs(e.residualJ));
  }
  const last = trial.sample();
  near(last.linearVelocity[1], -9.81 * 0.4, 5e-5);
  near(last.centerOfMass[1], 8 - 0.5 * 9.81 * 0.4 ** 2, 0.04);
  assert.ok(worstResidual < 0.03);
  near(last.measuredSubtotalJ, first.measuredSubtotalJ, 0.7);
});

test('known force work uses actual displacement from accepted World ticks', async (t) => {
  const trial = await makeSphereTrial({gravityY: 0, velocity: [0.5, 0, 0]});
  t.after(() => trial.dispose());
  const first = trial.sample();
  let steps = 0, work = 0;
  for (; steps < 24; steps++) {
    const e = trial.step({force: [6, 0, 0]});
    assert.deepEqual(e.unknown, []);
    assert.deepEqual(e.appliedForce, [6, 0, 0]);
    near(e.hostForceWorkJ, 6 * (e.after.centerOfMass[0] - e.before.centerOfMass[0]), 1e-13);
    assert.ok(Math.abs(e.residualJ) < 0.005);
    work += e.hostForceWorkJ;
  }
  const last = trial.sample();
  near(last.linearVelocity[0], 0.5 + 6 / theoreticalMass * 0.4, 5e-5);
  near(last.centerOfMass[0], 0.5 * 0.4 + (6 / theoreticalMass) * 0.4 ** 2 / 2, 0.015);
  near(work, 6 * (last.centerOfMass[0] - first.centerOfMass[0]), 1e-12);
  near(last.translationJ - first.translationJ, work, 0.12);
  assert.ok(work > 2);
});

test('contact can lower the measured mechanical subtotal; losses remain unknown', async (t) => {
  const trial = await makeSphereTrial({height: 1.5});
  t.after(() => trial.dispose());
  const start = trial.sample();
  let sawContactRisk = false;
  for (let i = 0; i < 120; i++) {
    const e = trial.step();
    if (e.unknown.includes('contact-work')) {
      assert.equal(e.residualJ, null);
      sawContactRisk = true;
    }
  }
  assert.ok(sawContactRisk);
  const end = trial.sample();
  near(end.centerOfMass[1], RADIUS, 0.03);
  assert.ok(end.measuredSubtotalJ < start.measuredSubtotalJ * 0.3);
});

test('applied torque and later angular motion do not silently become zero-work terms', async (t) => {
  const trial = await makeSphereTrial({gravityY: 0});
  t.after(() => trial.dispose());
  const driven = trial.step({torque: [0, 1, 0]});
  assert.deepEqual(driven.unknown, ['rotation-or-torque-work']);
  assert.equal(driven.residualJ, null);
  assert.ok(driven.after.angularVelocity[1] > 0);
  const coast = trial.step();
  assert.deepEqual(coast.unknown, ['rotation-or-torque-work']);
  assert.equal(coast.residualJ, null);
});

test('same-build checkpoint replay reproduces every audit field exactly', async (t) => {
  const trial = await makeSphereTrial();
  t.after(() => trial.dispose());
  for (let i = 0; i < 12; i++) trial.step({force: [6, 0, 0]});
  const restored = await makeSphereTrial({}, trial.checkpoint());
  t.after(() => restored.dispose());
  assert.deepEqual(restored.sample(), trial.sample());
  for (let i = 0; i < 18; i++) assert.deepEqual(restored.step({force: [6, 0, 0]}),
    trial.step({force: [6, 0, 0]}));
});
