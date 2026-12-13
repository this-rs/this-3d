import assert from 'node:assert/strict';
import test from 'node:test';
import {createPortWitness} from './coordinator.mjs';
import {config} from './run.mjs';

test('integer rates advance independently; conservative transfer converges to an analytic reference', () => {
  function run(dt, outerTicks) {
    const host = createPortWitness({...config, dt});
    let result;
    for (let tick = 0; tick < outerTicks; tick++) result = host.advance(tick);
    assert.equal(result.fineTick, 6 * outerTicks);
    assert.equal(result.inventory.samples, 3 * outerTicks);
    assert.equal(result.concentration.samples, 2 * outerTicks);
    assert.ok(Math.abs(result.residualMoles) < 2e-14);
    assert.ok(result.transferredMoles > 2);
    assert.ok(Math.abs(7 - result.inventory.amountMoles - result.transferredMoles) < 2e-14);
    assert.ok(Math.abs(5 * result.concentration.molPerCubicMetre - 1 - result.transferredMoles) < 2e-14);
    const exact = 3.3 * Math.exp(-0.42 * result.fineTick * dt);
    return Math.abs(result.inventory.amountMoles / 2 - result.concentration.molPerCubicMetre - exact);
  }
  const coarse = run(0.05, 20);
  const fine = run(0.025, 40);
  assert.ok(coarse > 0.004 && fine < 0.55 * coarse && fine < 0.004);
});

test('one incompatible port and two compatible but unsupported unit tags both reject', () => {
  const kgRight = {...config.concentration, unit: 'kg'};
  assert.throws(() => createPortWitness({...config, concentration: kgRight}), /exchange units/);
  assert.throws(() => createPortWitness({...config,
    inventory: {...config.inventory, unit: 'kg'}, concentration: kgRight}), /exchange units/);
  assert.throws(() => createPortWitness({...config,
    inventory: {...config.inventory, stride: 1.5}}), /descriptor/);
  assert.throws(() => createPortWitness({...config,
    inventory: {...config.inventory, stride: 63},
    concentration: {...config.concentration, stride: 64}}), /scheduling/);
});

test('second participant rejects after a staged first batch; both states, clocks, ledger and retry are atomic', () => {
  const host = createPortWitness(config);
  host.advance(0);
  const before = host.snapshot();
  const control = createPortWitness(config, before);
  const accepted = control.advance(1);
  // Calculate the first right-processor batch independently; the guard falls
  // between that batch and the successful second batch. First owner prepares
  // all three of its own batches before the second owner runs.
  let a = before.inventory.amountMoles;
  let b = before.concentration.molPerCubicMetre * 5;
  for (let step = 0; step < 3; step++) {
    const transferred = 0.03 * (a / 2 - b / 5);
    a -= transferred; b += transferred;
  }
  const cap = (b / 5 + accepted.concentration.molPerCubicMetre) / 2;
  assert.ok(before.concentration.molPerCubicMetre < b / 5 &&
    b / 5 < cap && cap < accepted.concentration.molPerCubicMetre);
  assert.throws(() => host.advance(1, {maxConcentration: cap}), /concentration admission rejected/);
  assert.deepEqual(host.snapshot(), before);
  assert.throws(() => host.advance(0), /stale outer tick/);
  assert.deepEqual(host.snapshot(), before);
  assert.deepEqual(host.advance(1), accepted);
});

test('restart reproduces the combined receipt, and both participant clocks and manifest are checked', () => {
  const host = createPortWitness(config);
  for (let tick = 0; tick < 10; tick++) host.advance(tick);
  const saved = JSON.parse(JSON.stringify(host.snapshot()));
  const resumed = createPortWitness(config, saved);
  for (let tick = 10; tick < 20; tick++) assert.deepEqual(resumed.advance(tick), host.advance(tick));
  saved.inventory.samples++;
  assert.throws(() => createPortWitness(config, saved), /participant clock/);
  saved.inventory.samples--;
  saved.concentration.samples++;
  assert.throws(() => createPortWitness(config, saved), /participant clock/);
  assert.throws(() => createPortWitness({...config, dt: 0.025}, saved), /checkpoint/);
});

test('a detached receipt cannot mutate either participant', () => {
  const host = createPortWitness(config);
  const receipt = host.advance(0);
  const before = host.snapshot();
  receipt.inventory.amountMoles = 100;
  receipt.concentration.molPerCubicMetre = 10;
  receipt.fineTick = 0;
  assert.deepEqual(host.snapshot(), before);
});
