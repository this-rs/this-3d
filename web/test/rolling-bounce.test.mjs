// Rolling and bouncing against closed forms: a ball down a slope with and
// without slipping, a ball that rolls on the level and should never stop, a
// bounce at an angle, two balls that meet. What the engine freezes during a
// tick is what bounds each of them, and is measured with it.
import test from 'node:test';
import {equal, ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {DT, G, bounce, dot, incline, meeting, rolling, stepped} from '../support/rigid-scenes.mjs';

const near = (actual, expected, tolerance, what = '') => ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} ≠ ${expected} (±${tolerance})`);
async function played(t, document, ticks, options = [], each) {
  const world = await createWorld(document, {journalLimit: 0});
  t.after(() => world.dispose());
  for (let tick = 0; tick < ticks; tick++) { world.step([], tick < options.length ? options[tick] : {}); each?.(world); }
  return world;
}

test('a ball rolls down a slope at 5/7 of g sin θ when friction can turn it, and slips at g (sin θ − μ cos θ) when it cannot', async t => {
  const radius = .15, rows = [];
  for (const [degrees, mu] of [[10, .6], [20, .6], [30, .6], [20, .05], [30, .1], [40, .15]]) {
    const {angle, along, up, lift} = incline(degrees), rolls = mu >= 2 / 7 * Math.tan(angle), document = rolling(mu, {degrees, radius});
    const a = rolls ? 5 / 7 * G * Math.sin(angle) : G * (Math.sin(angle) - mu * Math.cos(angle)), alpha = rolls ? a / radius : 5 * mu * G * Math.cos(angle) / (2 * radius);
    const world = await played(t, document, 60), from = document.scene.nodes[1].position, p = world.pose('ball').position, {linearVelocity, angularVelocity} = world.rigidBodyKinematics('ball');
    const rolled = dot(p.map((v, k) => v - from[k]), along), speed = dot(linearVelocity, along), spin = -angularVelocity[2], sunk = radius - dot([p[0], p[1] - lift, 0], up);
    near(rolled, stepped(a, 60), .004 * rolled, `${degrees}° μ ${mu}: metres after one second`);
    near(speed, a, .005 * a, `${degrees}° μ ${mu}: speed`);
    near(spin, alpha, .02 * alpha, `${degrees}° μ ${mu}: spin`);
    // Without slipping the foot is still; it slips where friction is short.
    if (rolls) near(speed, spin * radius, .02 * speed, 'no slip'); else ok(speed - spin * radius > .1 * speed, 'it slips');
    ok(Math.abs(p[2]) < 1e-3);
    rows.push({degrees, mu, rolls, metres: +rolled.toFixed(4), law: +stepped(a, 60).toFixed(4), spin: +spin.toFixed(2), spinLaw: +alpha.toFixed(2), sunkMillimetres: +(sunk * 1000).toFixed(2)});
  }
  // The law of a body that slides without turning, or of a hollow ball, is far away.
  ok(Math.abs(rows[1].metres - stepped(G * Math.sin(20 * Math.PI / 180), 60)) > .4 && Math.abs(rows[1].metres - stepped(3 / 5 * G * Math.sin(20 * Math.PI / 180), 60)) > .15);
  t.diagnostic(JSON.stringify(rows));
});

/** A ball set rolling on the level at `speed` by one tick of force and torque. */
const level = (radius, density) => { const document = rolling(.8, {degrees: 0, radius, density, length: 50, from: -45}); return document; };
const set = (speed, radius, density) => { const m = density * 4 / 3 * Math.PI * radius ** 3; return [{wrenches: [{body: 'ball', atTick: 0, force: [m * speed / DT, 0, 0], torque: [0, 0, -.4 * m * radius * speed / DT]}]}]; };
test('on the level a ball keeps rolling: it loses under 1 % in two seconds, sinks by what it turns in a tick, and cannot turn more than π/4 in one', async t => {
  const radius = .15, density = 500, rows = [];
  for (const speed of [.5, 1, 2, 4, 6, 8, 12]) {
    const turn = speed / radius * DT, document = level(radius, density);
    let sunk = 0, spin = 0;
    const world = await played(t, document, 121, set(speed, radius, density), w => { sunk = Math.max(sunk, 4 + radius - w.pose('ball').position[1]); spin = Math.max(spin, -w.rigidBodyKinematics('ball').angularVelocity[2]); });
    const kept = world.rigidBodyKinematics('ball').linearVelocity[0] / speed;
    // The point of contact is fixed to the ball for a tick of four sub-steps, and lifts as the ball turns: r(1 − cos ¾ωdt).
    const lifted = radius * (1 - Math.cos(.75 * turn));
    if (turn < .25) near(sunk, lifted, .1 * lifted + 1e-4, `${speed} m/s: sinks`);
    ok(sunk < Math.min(lifted, .008) + 1e-4, `${speed} m/s: sinks ${sunk} m`);
    if (turn < .7) ok(kept > .99 && kept <= 1, `${speed} m/s: keeps ${kept}`);
    ok(spin * DT <= Math.PI / 4 + 1e-4, `turns ${spin * DT} rad in a tick`);
    // Faster than that it cannot roll: the ground slows it down to what it can turn.
    if (turn > Math.PI / 4) { ok(kept < .9, `${speed} m/s: keeps ${kept}`); near(spin, Math.PI / 4 / DT, .02); }
    rows.push({speed, radiansPerTick: +turn.toFixed(3), keptPercent: +(kept * 100).toFixed(2), sunkMillimetres: +(sunk * 1000).toFixed(2), lawMillimetres: +(lifted * 1000).toFixed(2)});
  }
  t.diagnostic(JSON.stringify(rows));
});

test('thrown at a plate at an angle, a ball leaves with e times the speed it came with across the plate; along it, friction is short of Coulomb', async t => {
  const speed = 5, radius = .1, rows = [];
  for (const degrees of [0, 15, 45, 75]) for (const restitution of [0, .5, 1]) for (const mu of [0, .1, .6]) {
    const world = await played(t, bounce({speed, degrees, restitution, mu, radius}), 60), {linearVelocity: [x, y, z], angularVelocity} = world.rigidBodyKinematics('ball');
    const angle = degrees * Math.PI / 180, normal = speed * Math.cos(angle), tangent = speed * Math.sin(angle);
    near(y, restitution * normal, 2e-5, `${degrees}° e ${restitution} μ ${mu}: away from the plate`);
    ok(Math.abs(z) < 1e-6);
    // Impulse along the plate for a unit of mass: what stops the foot of a ball, 2/7 of its speed, unless friction gives less.
    const law = Math.min(2 / 7 * tangent, mu * (1 + restitution) * normal), given = tangent - x;
    ok(given > -1e-5 && given <= law + .12 * law + 1e-5, `${degrees}° e ${restitution} μ ${mu}: ${given} of ${law}`);
    // It turns the ball by that impulse times its arm, J·r = I·ω; the arm is the one the tick started with, longer by what was left to fall.
    const spin = -angularVelocity[2], least = 5 * given / (2 * radius);
    ok(spin > .97 * least - 1e-3 && spin < 1.03 * least * (1 + normal * DT / radius) + 1e-3, `${degrees}° e ${restitution} μ ${mu}: spin ${spin}, ${least} for an arm of a radius`);
    if (law > 0) rows.push({degrees, restitution, mu, share: +(given / law).toFixed(2)});
  }
  // Without friction nothing changes along the plate, at any angle.
  const slick = await played(t, bounce({speed, degrees: 60, mu: 0}), 60);
  near(slick.rigidBodyKinematics('ball').linearVelocity[0], speed * Math.sin(Math.PI / 3), 1e-5);
  // Friction acts while the ball is stopped, not while it is sent back: the rebound's part, e/(1 + e), is missing at least where it slips.
  const share = (d, e, m) => rows.find(row => row.degrees === d && row.restitution === e && row.mu === m).share;
  ok(share(45, 1, .1) < .55 && share(45, .5, .1) < .72 && share(45, 0, .1) > .8, JSON.stringify(rows.filter(row => row.mu === .1)));
  t.diagnostic(JSON.stringify(rows));
});

test('two balls that meet head on exchange their speeds by the law of their masses; off centre momentum holds and the direction is a little off', async t => {
  const rows = [];
  for (const ratio of [.2, 1, 3]) for (const restitution of [0, .5, 1]) for (const [aside, slow] of [[0, 1], [.1, 1], [.1, .1]]) {
    // The direction of the shock is the one seen when the contact was foreseen: a tick before they touch, or two centimetres.
    const speeds = [3 * slow, -2 * slow], world = await played(t, meeting({ratio, restitution, aside, speeds}), slow === 1 ? 40 : 200), [a, b] = ['a', 'b'].map(id => world.rigidBodyKinematics(id).linearVelocity);
    const sine = aside / .2, normal = [Math.sqrt(1 - sine * sine), sine], closing = (speeds[0] - speeds[1]) * normal[0], impulse = (1 + restitution) * closing / (1 + 1 / ratio);
    const law = [speeds[0] - impulse * normal[0], -impulse * normal[1]], error = Math.hypot(a[0] - law[0], a[1] - law[1]) / (speeds[0] - speeds[1]);
    near(a[0] + ratio * b[0], speeds[0] + ratio * speeds[1], 3e-6, 'momentum');
    near(a[1] + ratio * b[1], 0, 3e-6, 'momentum across');
    if (!aside) ok(error < 1e-6, `head on: ${error}`);
    else ok(error < (slow === 1 ? .25 : .08), `off centre, ${slow}: ${error}`);
    // Energy: never more than before, and all of it when nothing is lost to the shock.
    const energy = v => v.reduce((sum, x) => sum + x * x, 0), before = speeds[0] ** 2 + ratio * speeds[1] ** 2, after = energy(a) + ratio * energy(b);
    ok(after <= before * (1 + 1e-5) && (restitution < 1 || after > before * (1 - 1e-5)), `${after} of ${before}`);
    if (aside) rows.push({ratio, restitution, metresPerTick: +(5 * slow * DT).toFixed(4), errorPercent: +(error * 100).toFixed(2)});
  }
  equal(rows.length, 18);
  // Left to sleep, a ball that drifts slower than 0.1 m/s stops, in the middle of nothing: `canSleep: false` is for this.
  for (const [canSleep, speed] of [[undefined, 0], [false, .08]]) {
    const document = meeting({speeds: [.08, .08]});
    for (const body of document.simulation.bodies) if (canSleep === undefined) delete body.canSleep;
    near((await played(t, document, 60)).rigidBodyKinematics('a').linearVelocity[0], speed, 1e-6, 'drifting');
  }
  t.diagnostic(JSON.stringify(rows));
});
