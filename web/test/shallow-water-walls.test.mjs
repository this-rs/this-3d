import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

test('closed channel preserves a stationary lake and validates boundary mode', () => {
  const options = {cellWidth: .1, depth: [1,1,1,1]};
  for (const boundary of ['outflow', null, {left: 'reflecting'}]) {
    throws(() => createShallowWater1D({...options, boundary}), /Invalid shallow-water boundary/);
  }
  const world = createShallowWater1D({...options, boundary: 'reflecting'});
  world.advance(2);
  deepEqual([...world.state().depth], options.depth);
  deepEqual([...world.state().discharge], [0,0,0,0]);
});

test('walls stop net water transport and exchange momentum, unlike a periodic reach', () => {
  const depth = Array(8).fill(1), discharge = Array(8).fill(.25);
  const input = {cellWidth: .25, depth, discharge};
  const closed = createShallowWater1D({...input, boundary: 'reflecting'});
  const periodic = createShallowWater1D({...input, boundary: 'periodic'});
  const legacy = createShallowWater1D(input);
  const sum = cells => cells.reduce((a,b) => a+b, 0);
  closed.advance(.02);
  const first = closed.state();
  ok(first.depth[0] < 1 && first.depth.at(-1) > 1, 'positive transport depletes the upwind cell and piles up water at the wall');
  ok(sum(first.discharge) < sum(discharge), 'wall reaction removes forward momentum');
  for (let i = 0; i < 80; i++) closed.advance(.02);
  ok(Math.abs(sum(closed.state().depth) - sum(depth)) < 1e-12);
  for (const world of [periodic,legacy]) world.advance(.02);
  deepEqual(periodic.state(), legacy.state(), 'default periodic semantics stay unchanged');
  deepEqual([...periodic.state().depth], depth);
  deepEqual([...periodic.state().discharge], discharge);
});

test('a reflected reach agrees with the mirrored half of a periodic channel', () => {
  const cellWidth = .075;
  const depth = [1.0,1.3,1.1,1.2,.9,1.05,1.3,1.4];
  const discharge = [.1,-.2,.3,0,.2,-.25,.25,-.2];
  const closed = createShallowWater1D({cellWidth, depth, discharge, boundary: 'reflecting'});
  // Extend depth evenly and discharge oddly across both end walls.
  const mirror = createShallowWater1D({cellWidth,
    depth: [...depth, ...depth.slice().reverse()],
    discharge: [...discharge, ...discharge.slice().reverse().map(v => -v)],
  });
  for (let i = 0; i < 100; i++) {
    const a = closed.advance(.03), b = mirror.advance(.03);
    equal(a.substeps, b.substeps);
    equal(a.time, b.time);
    for (const key of ['depth','discharge']) {
      const expected = mirror.state()[key], actual = closed.state()[key];
      for (let j = 0; j < depth.length; j++) ok(Math.abs(expected[j] - actual[j]) < 1e-13);
    }
  }
});

test('a small standing wave converges toward the closed-channel linear reference', () => {
  const H = 1, gravity = 9.81, length = 6, A = 1e-4, end = .45;
  const c = Math.sqrt(gravity*H), k = Math.PI/length;
  function meanDepthError(n) {
    const cellWidth = length/n, z = k*cellWidth/2, avg = Math.sin(z)/z;
    const mode = Array.from({length: n}, (_,i) => avg*Math.cos(k*(i+.5)*cellWidth));
    const world = createShallowWater1D({cellWidth, gravity,
      depth: mode.map(v => H+A*v), boundary: 'reflecting'});
    for (let i=0; i<27; i++) world.advance(1/60);
    const {time, depth, discharge} = world.state();
    ok(Math.abs(time-end) < 1e-14);
    ok(discharge[Math.floor(n/2)] > .63*A*c, 'the standing wave generates the expected flow direction');
    return depth.reduce((sum,h,i) => sum + Math.abs(h - (H+A*mode[i]*Math.cos(k*c*end))),0)/n;
  }
  const coarse = meanDepthError(24), fine = meanDepthError(96);
  ok(fine < .4*coarse && fine < .02*A, JSON.stringify({coarse,fine}));
  console.log('Standing-wave mean absolute depth error (m):', {coarse,fine});
});
