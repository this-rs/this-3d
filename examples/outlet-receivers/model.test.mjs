import assert from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater2D} from '../../web/src/shallow-water-2d.js';
import {createOutletReceivers} from './coordinator.mjs';
import {fixture} from './fixture.mjs';

const near = (x, y, tolerance = 2e-14) =>
  assert.ok(Math.abs(x-y) <= tolerance, x + ' != ' + y);

// Independent first-step critical-flow oracle: constant initial head and
// exactly one CFL substep, so volume = C * width * h_c * sqrt(g*h_c) * dt.
const plusX = 0.75 * 0.30 * 0.30 * Math.sqrt(2.7) * 0.004;
const minusZ = 0.60 * 0.20 * (1/3) * Math.sqrt(3) * 0.004;

test('a real finite-volume basin feeds two distinct receivers in one step', () => {
  const host = createOutletReceivers(fixture());
  const before = host.state();
  const result = host.advance(0), after = host.state();
  assert.equal(result.substeps, 1);
  assert.equal(after.time, 0.004);
  assert.deepEqual(after.received.map(x => [x.side, x.index]), [['+x', 1], ['-z', 2]]);
  near(before.basinVolume - after.basinVolume, plusX + minusZ);
  near(after.received[0].volume - before.received[0].volume, plusX);
  near(after.received[1].volume - before.received[1].volume, minusZ);
  near(after.received[0].depth, 0.12 + plusX/0.40);
  near(after.received[1].depth, 0.22 + minusZ/0.70);
  near(after.residual, 0);
});

test('one closed outlet neither loses nor gains water', () => {
  const config = fixture();
  config.basin.outlets[0].coefficient = 0;
  const host = createOutletReceivers(config);
  for (let i=0; i<20; i++) host.advance(i);
  const end = host.state();
  assert.equal(end.received[0].depth, 0.12);
  assert.ok(end.received[1].depth > 0.22);
  near(end.residual, 0);
});

test('late capacity failure leaves field, vessels, clock and ledger unchanged', () => {
  const config = fixture();
  config.vessels[1].capacityDepth = 0.22 + 1.1*minusZ/0.70;
  const host = createOutletReceivers(config);
  host.advance(0);
  const before = host.checkpoint();

  // The actual donor WOULD advance and emit both packets on this step.
  const independent = createShallowWater2D({...config.basin, snapshot:before.basin});
  independent.advance(config.stepSeconds);
  for (let i=0; i<2; i++) {
    assert.ok(independent.outletLedger()[i].volume > before.basin.outletVolumes[i]);
  }
  assert.throws(() => host.advance(1), /capacity at -z:2/);
  assert.deepEqual(host.checkpoint(), before);
  assert.throws(() => host.advance(0), /stale/);
  assert.deepEqual(host.checkpoint(), before);
});

test('trusted JSON checkpoints reproduce the same field and independent receivers', () => {
  const config = fixture(), host = createOutletReceivers(config);
  for (let i=0; i<20; i++) host.advance(i);
  const snapshot = JSON.parse(JSON.stringify(host.checkpoint()));
  const restarted = createOutletReceivers({...config, vessels:[...config.vessels].reverse()}, snapshot);
  for (let i=20; i<40; i++) { host.advance(i); restarted.advance(i); }
  assert.deepEqual(restarted.checkpoint(), host.checkpoint());
  const edited = structuredClone(snapshot);
  edited.depths[0] += 0.01;
  assert.throws(() => createOutletReceivers(config, edited), /face ledger/);
  assert.throws(() => createOutletReceivers({...config, stepSeconds:0.005}, snapshot), /manifest/);
  assert.throws(() => createOutletReceivers({...config, vessels:[config.vessels[0], config.vessels[0]]}), /duplicate/);
});
