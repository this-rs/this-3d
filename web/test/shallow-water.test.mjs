import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

test('preserves a uniform moving wet state and detaches input and output', () => {
  const h = [2, 2, 2], q = new Float64Array([3, 3, 3]);
  const world = createShallowWater1D({cellWidth: .5, depth: h, discharge: q});
  h[1] = 100;
  q[2] = 0;
  world.state().depth.fill(-1);
  const {time, substeps} = world.advance(1);
  equal(time, 1);
  ok(substeps > 1);
  deepEqual([...world.state().depth], [2, 2, 2]);
  deepEqual([...world.state().discharge], [3, 3, 3]);
});

function integral(values, dx) {
  return values.reduce((total, x) => total + x * dx, 0);
}

test('discontinuous periodic flow conserves volume and discharge without clipping', () => {
  const dx = .025, n = 160;
  const depth = Array.from({length: n}, (_, i) => i < n / 2 ? 2 : 1);
  const world = createShallowWater1D({cellWidth: dx, depth});
  for (let i = 0; i < 80; i++) world.advance(1/60);
  const evolved = world.state();
  ok(Math.abs(integral(evolved.depth, dx) - 6) < 1e-12);
  ok(Math.abs(integral(evolved.discharge, dx)) < 1e-12);
  ok(evolved.depth.every(h => h > 0));
  ok(evolved.discharge.some(q => q > .1) && evolved.discharge.some(q => q < -.1));
});

test('rejects invalid input and rolls back a partially computed substep sequence', () => {
  for (const depth of [[1, 0, 1], [1, '1', 1], [1, , 1], [1, Infinity, 1], [1, 1]]) {
    throws(() => createShallowWater1D({cellWidth: 1, depth}), /Invalid shallow-water/);
  }
  throws(() => createShallowWater1D({cellWidth: 1, depth: [1, 1, 1], discharge: [0, null, 0]}), /discharge/);
  const options = {cellWidth: .001, depth: [2, 1, 2]};
  const world = createShallowWater1D(options);
  world.advance(.002);
  const before = world.state();
  throws(() => world.advance(1), /CFL substep budget/);
  throws(() => world.advance(NaN), /duration/);
  deepEqual(world.state(), before);
  const control = createShallowWater1D(options);
  control.advance(.002);
  control.advance(.002);
  world.advance(.002);
  deepEqual(world.state(), control.state());
});

test('a computed depth below the admitted wet range is rejected without clipping', () => {
  const world = createShallowWater1D({
    cellWidth: 1, depth: [1e-6, 1e-6, 1e-6], discharge: [-1e-7, 0, 1e-7],
  });
  const before = world.state();
  throws(() => world.advance(.1), /state bounds/);
  deepEqual(world.state(), before);
});

test('refinement converges toward a nonlinear right-going simple-wave reference', () => {
  // For a flat bed, u-2c is constant in a right-going simple wave,
  // c = sqrt(gh), and characteristics propagate at u+c = 3c-2c0.
  // This exact solution is smooth at t=.5 s, before characteristics cross.
  const length = 8, gravity = 9.81, c0 = Math.sqrt(gravity), amplitude = .2, end = .5;
  const cAt = x => c0 + amplitude * Math.sin(2 * Math.PI * x / length);
  const exact = (x, t) => {
    let a = x - (c0 + 3*amplitude)*t, b = x - (c0 - 3*amplitude)*t;
    for (let i = 0; i < 50; i++) {
      const m = (a+b)/2;
      if (m + (3*cAt(m)-2*c0)*t < x) a = m;
      else b = m;
    }
    const c = cAt((a+b)/2), h = c*c/gravity;
    return [h, 2*h*(c-c0)];
  };
  const error = n => {
    const dx = length/n;
    const avg = (i, t, k) => Array.from({length: 8}, (_,j) => exact((i + (j+.5)/8)*dx, t)[k])
      .reduce((a,b) => a+b, 0)/8;
    const depth = Array.from({length: n}, (_, i) => avg(i, 0, 0));
    const discharge = Array.from({length: n}, (_, i) => avg(i, 0, 1));
    const world = createShallowWater1D({cellWidth: dx, gravity, depth, discharge});
    for (let i = 0; i < 30; i++) world.advance(end/30);
    const final = world.state();
    const l1 = (samples, j) => samples.reduce((sum, value, i) => sum + Math.abs(value-avg(i,end,j)), 0)/n;
    return [l1(final.depth,0), l1(final.discharge,1)];
  };
  const coarse = error(32), fine = error(128);
  for (let i = 0; i < coarse.length; i++) ok(fine[i] < .45*coarse[i], JSON.stringify({coarse,fine}));
  ok(fine[0] < .005 && fine[1] < .015, JSON.stringify(fine));
  console.log('Simple-wave L1 mean, [depth m, discharge m²/s]:', {coarse, fine});
});
