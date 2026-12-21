// Late failures of a coupled step: one participant has already been advanced
// when the other refuses. Nothing of the step may be published.
import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {createHydrostaticPlate1D, createHydrostaticPlatePair2D} from '@this-rs/3d/hydrostatic-plate';

test('1D plate: the water stage fails after a valid plate prediction, and nothing is published', () => {
  const cellWidth = .01, n = 21, gravity = 9.81, density = 1000, mass = 50, shallow = 1;
  // 100 N more than the weight and the water above the plate: the plate alone would start to rise.
  const plate = {cell: 15, mass, preload: mass * gravity + density * gravity * cellWidth * shallow + 100, stiffness: 0, damping: 0};
  // A 10 km column beside 1 m of water on 1 cm cells: the first tick would need more CFL substeps than a step may take.
  const broken = createHydrostaticPlate1D({cellWidth, gravity, density,
    depth: Array.from({length: n}, (_, i) => i < 5 ? 1e4 : shallow), plate});
  const before = broken.checkpoint();
  throws(() => broken.step(0), /CFL substep budget/);
  deepEqual(broken.checkpoint(), before);
  deepEqual([broken.state().tick, broken.state().velocity, broken.state().displacement, broken.state().waterWork], [0, 0, 0, 0]);
  // The refusal is the water's: the same plate over a calm basin accepts the tick and moves.
  const calm = createHydrostaticPlate1D({cellWidth, gravity, density, depth: Array(n).fill(shallow), plate});
  const receipt = calm.step(0);
  equal(receipt.tick, 1);
  ok(Math.abs(receipt.netUpwardForce - 100) < 1e-9 && Math.abs(receipt.velocity - 100 / mass / 60) < 1e-12, JSON.stringify(receipt));
  // And the refused model refuses again, identically, instead of drifting.
  throws(() => broken.step(0), /CFL substep budget/);
  deepEqual(broken.checkpoint(), before);
});

test('plate pair: the second coupling stage fails after the water was advanced once, and nothing is published', () => {
  const nx = 11, nz = 7, dx = .2, dz = .24, g = 10, rho = 1000, H = .63;
  const X = [.25, .30, .8, .98], Y = [.82, .30, 1.39, .98];
  const area = ([a, b, c, d]) => (c - a) * (d - b);
  const steady = (footprint, mass) => ({footprint, mass, stiffness: 15000, damping: 1200, preload: mass * g + rho * g * H * area(footprint)});
  // The second plate rises at 0.89 m/s under a constant extra support: the speed
  // bound of 0.9 m/s holds after the first half tick and is passed in the second.
  const fast = extra => ({footprint: Y, mass: 100, stiffness: 0, damping: 0, initialVelocity: .89,
    preload: 100 * g + rho * g * H * area(Y) + extra});
  const make = (extra, couplingSubsteps) => createHydrostaticPlatePair2D({nx, nz, dx, dz, gravity: g, density: rho,
    depth: Array(nx * nz).fill(H), plates: [steady(X, 90), fast(extra)], couplingSubsteps});
  const model = make(80, 2), before = model.checkpoint();
  throws(() => model.step(0), /vertical speed/);
  deepEqual(model.checkpoint(), before);
  equal(model.state().tick, 0);
  // With the first stage alone inside the bound it is the second that refused:
  // one extra newton less per kilogram and the whole tick passes, water moved.
  const gentle = make(40, 2), start = gentle.checkpoint();
  const receipt = gentle.step(0);
  equal(gentle.state().tick, 1);
  ok(receipt.plates[1].velocity > .89 && receipt.plates[1].velocity <= .9, JSON.stringify(receipt.plates[1]));
  notDeepEqual(gentle.checkpoint().water, start.water);
  // The refused model still refuses the same tick and still holds its first state.
  throws(() => model.step(0), /vertical speed/);
  deepEqual(model.checkpoint(), before);
});
