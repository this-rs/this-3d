import assert from 'node:assert/strict';
import test from 'node:test';
import {createCoupling} from './model.mjs';

const cfg = {leftVolume: 2, rightVolume: 5, conductance: 0.6,
  outerSeconds: 0.2, fineSteps: 8, left: 7, right: 1};
const close = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);

test('unequal volumes converge to the independent analytic decay under refinement', () => {
  const error = (fineSteps) => {
    const run = createCoupling({...cfg, fineSteps});
    let receipt;
    for (let t = 0; t < 20; t++) {
      receipt = run.advance(t);
      close(receipt.left + receipt.right, 8, 2e-14);
      close(7 - receipt.left, receipt.transferred, 2e-14);
      assert.equal(receipt.fineTick, (t + 1) * fineSteps);
    }
    const concentrationDifference = receipt.left / 2 - receipt.right / 5;
    return Math.abs(concentrationDifference - 3.3 * Math.exp(-0.42 * 4));
  };
  const errors = [4, 8, 16].map(error);
  assert.ok(errors[0] > 0.005 && errors[2] < 0.003);
  assert.ok(errors[1] < 0.55 * errors[0] && errors[2] < 0.55 * errors[1]);
});

test('mirroring both ports reverses ledger sign, and equal concentration does no work', () => {
  const forward = createCoupling(cfg).advance(0);
  const reverse = createCoupling({...cfg, leftVolume: 5, rightVolume: 2, left: 1, right: 7}).advance(0);
  assert.equal(reverse.left, forward.right);
  assert.equal(reverse.right, forward.left);
  assert.equal(reverse.transferred, -forward.transferred);
  const equal = createCoupling({...cfg, left: 2, right: 5}).advance(0, 0);
  assert.equal(equal.throughput, 0);
  assert.equal(equal.transferred, 0);
  assert.equal(equal.left, 2);
  assert.equal(equal.right, 5);
});

test('late throughput refusal and stale ticks leave the entire checkpoint unchanged', () => {
  const run = createCoupling(cfg);
  run.advance(0);
  const before = run.snapshot();
  const control = createCoupling(cfg, before);
  const accepted = control.advance(1);
  assert.ok(accepted.throughput > 0);
  const firstFlow = cfg.conductance * (cfg.outerSeconds / cfg.fineSteps) *
    (before.left / cfg.leftVolume - before.right / cfg.rightVolume);
  assert.ok(firstFlow < accepted.throughput);
  assert.throws(() => run.advance(1, (firstFlow + accepted.throughput) / 2), /late throughput/);
  assert.throws(() => run.advance(0), /stale outer tick/);
  assert.deepEqual(run.snapshot(), before);
  assert.deepEqual(run.advance(1, accepted.throughput), accepted);
  assert.deepEqual(run.snapshot(), control.snapshot());
});

test('JSON restore reproduces future state, and incompatible states reject', () => {
  const run = createCoupling(cfg);
  for (let t = 0; t < 6; t++) run.advance(t);
  const saved = JSON.parse(JSON.stringify(run.snapshot()));
  const resumed = createCoupling(cfg, saved);
  for (let t = 6; t < 16; t++) assert.deepEqual(run.advance(t), resumed.advance(t));
  assert.deepEqual(run.snapshot(), resumed.snapshot());
  assert.throws(() => createCoupling({...cfg, fineSteps: 4}, saved), /checkpoint/);
  assert.throws(() => createCoupling(cfg, {...saved, fineTick: 1}), /checkpoint/);
  assert.throws(() => createCoupling(cfg, {...saved, transferred: saved.transferred + 1}), /checkpoint/);
  const zero = createCoupling({...cfg, left: -0, right: -0});
  assert.deepEqual(zero.snapshot(), JSON.parse(JSON.stringify(zero.snapshot())));
  assert.throws(() => createCoupling({...cfg, conductance: 10, outerSeconds: 2}), /unstable/);
});
