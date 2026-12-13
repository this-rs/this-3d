import assert from 'node:assert/strict';
import test from 'node:test';
import {config} from './run.mjs';
import {createFieldWorkWitness} from './witness.mjs';

const near = (a, b, tol = 1e-14) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('independent exact one-step reference transfers energy in both launch directions', () => {
  // At dt=1/2, g=2, with zero displacements, multiplying all three
  // midpoint momentum rows by 16 gives this independent exact system:
  // [ 18 -1   2 ] [v0]   16 * [v0_start]
  // [ -1 35   6 ] [v1] = 16 * [2*v1_start]
  // [ -2 -6  52 ] [ v]   16 * [3*v_start]
  // Exact rational elimination, not the implementation's Schur expressions.
  const forward = createFieldWorkWitness({...config, dt: 0.5});
  const f = forward.advance(0);
  const F = forward.snapshot();
  near(F.field.x[0], 928 / 2095);
  near(F.field.x[1], 4 / 419);
  near(F.oscillator.x, 38 / 2095);
  near(F.field.v[0], 2 * 1856 / 2095 - 1);
  near(F.field.v[1], 2 * 8 / 419);
  near(F.oscillator.v, 2 * 76 / 2095);
  assert.ok(f.fieldWork < -0.005 && f.oscillatorWork > 0.005);
  near(f.fieldWork + f.oscillatorWork, 0);
  near(f.fieldChange, f.fieldWork);
  near(f.oscillatorChange, f.oscillatorWork);
  near(f.fieldForce[1], 3 * f.fieldForce[0]);

  const reverse = createFieldWorkWitness({...config, dt: 0.5,
    field: {x: [0, 0], v: [0, 0]}, oscillator: {x: 0, v: 1}});
  const r = reverse.advance(0);
  const R = reverse.snapshot();
  near(R.field.x[0], -114 / 2095);
  near(R.field.x[1], -33 / 419);
  near(R.oscillator.x, 1887 / 4190);
  near(R.field.v[0], -2 * 228 / 2095);
  near(R.field.v[1], -2 * 66 / 419);
  near(R.oscillator.v, 2 * 1887 / 2095 - 1);
  assert.ok(r.fieldWork > 0.1 && r.oscillatorWork < -0.1);
  near(r.fieldWork + r.oscillatorWork, 0);
});

test('zero coupling leaves oscillator at rest; sign reversal reflects its phase', () => {
  const zero = createFieldWorkWitness({...config, coupling: 0});
  const positive = createFieldWorkWitness(config);
  const negative = createFieldWorkWitness({...config, coupling: -config.coupling});
  for (let t = 0; t < 30; t++) {
    const z = zero.advance(t);
    const p = positive.advance(t);
    const n = negative.advance(t);
    assert.deepEqual(zero.snapshot().oscillator, {x: 0, v: 0});
    assert.equal(Math.abs(z.oscillatorWork), 0);
    near(z.energy, 0.5);
    near(p.fieldWork, n.fieldWork);
    near(p.oscillatorWork, n.oscillatorWork);
    assert.deepEqual(positive.snapshot().field, negative.snapshot().field);
    near(positive.snapshot().oscillator.x, -negative.snapshot().oscillator.x);
    near(positive.snapshot().oscillator.v, -negative.snapshot().oscillator.v);
  }
  assert.ok(Math.abs(positive.snapshot().oscillator.x) > 0.05);
});

test('long-bound control conserves total energy while each side changes', () => {
  const host = createFieldWorkWitness(config);
  let maxDrift = 0, peakTransferred = 0;
  for (let t = 0; t < 240; t++) {
    const r = host.advance(t);
    maxDrift = Math.max(maxDrift, Math.abs(r.energy - 0.5));
    peakTransferred = Math.max(peakTransferred, host.snapshot().oscillatorWork);
    assert.ok(r.residual < 1e-14);
  }
  assert.ok(maxDrift < 5e-14);
  assert.ok(peakTransferred > 0.1);
});

test('late oscillator refusal leaves field, oscillator, time and both work ledgers unchanged', () => {
  const host = createFieldWorkWitness(config);
  host.advance(0);
  const before = host.snapshot();
  const control = createFieldWorkWitness(config, before);
  const accepted = control.advance(1);
  const after = control.snapshot();
  const cap = (Math.abs(before.oscillator.x) + Math.abs(after.oscillator.x)) / 2;
  assert.ok(cap < Math.abs(after.oscillator.x));
  assert.notDeepEqual(before.field, after.field);
  assert.throws(() => host.advance(1, {maxDisplacement: cap}), /oscillator admission rejected/);
  assert.deepEqual(host.snapshot(), before);
  assert.throws(() => host.advance(0), /stale tick/);
  assert.deepEqual(host.advance(1), accepted);
  assert.deepEqual(host.snapshot(), after);
});

test('JSON restart reproduces every receipt bit and rejects incompatible manifests or ledgers', () => {
  const host = createFieldWorkWitness(config);
  for (let t = 0; t < 97; t++) host.advance(t);
  const saved = JSON.parse(JSON.stringify(host.snapshot()));
  const resumed = createFieldWorkWitness(config, saved);
  for (let t = 97; t < 180; t++) assert.deepEqual(host.advance(t), resumed.advance(t));
  assert.deepEqual(host.snapshot(), resumed.snapshot());
  assert.throws(() => createFieldWorkWitness({...config, coupling: 0}, saved), /checkpoint/);
  assert.throws(() => createFieldWorkWitness(config, {...saved, oscillatorWork: 1}), /ledger/);
});
