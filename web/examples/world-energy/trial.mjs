import {createWorld} from '@this-rs/3d/world';

export const BODY = 'probe';
export const RADIUS = 0.35;
export const DENSITY = 10;
const DT = 1 / 60;
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const norm = (v) => Math.hypot(...v);
const vector = (v) => Array.isArray(v) && v.length === 3 &&
  v.every(Number.isFinite) && norm(v) <= 50;
const zero = [0, 0, 0];

// Keep the scenario private: no other bodies, actors, forces or terrain can
// invalidate the known free-flight fixture. The engine's default floor remains.
export async function makeSphereTrial({gravityY = -9.81, height = 8, velocity = [0, 0, 0]} = {}, snapshot) {
  if (!Number.isFinite(gravityY) || gravityY < -20 || gravityY > 0 ||
      !Number.isFinite(height) || height <= RADIUS || height > 100 ||
      !vector(velocity) || norm(velocity) > 10) {
    throw new RangeError('invalid sphere trial');
  }
  const doc = {format: 'this.world/1', scene: {version: '2', nodes: [
    {id: BODY, position: [0, height, 0], primitive: {kind: 'sphere', radius: RADIUS}},
  ]}, simulation: {gravity: [0, gravityY, 0], bodies: [
    {id: BODY, mode: 'dynamic', shape: {kind: 'sphere', radius: RADIUS},
      density: DENSITY, velocity: [...velocity], restitution: 0},
  ]}};
  const world = await createWorld(doc, {snapshot, journalLimit: 0});
  function sample() {
    const k = world.rigidBodyKinematics(BODY);
    if (!k) return null;
    const translation = 0.5 * k.mass * dot(k.linearVelocity, k.linearVelocity);
    const gravityPotential = -k.mass * gravityY * k.centerOfMass[1];
    return {tick: k.tick, mass: k.mass, centerOfMass: k.centerOfMass,
      linearVelocity: k.linearVelocity, angularVelocity: k.angularVelocity,
      translationJ: translation, gravityPotentialJ: gravityPotential,
      measuredSubtotalJ: translation + gravityPotential};
  }
  function step(input = {}) {
    const {force, torque} = input;
    if ((force !== undefined && !vector(force)) || (torque !== undefined && !vector(torque))) {
      throw new RangeError('invalid audit wrench');
    }
    const before = sample();
    const options = force === undefined && torque === undefined ? {} :
      {wrenches: [{body: BODY, atTick: world.tick,
        ...(force === undefined ? {} : {force}), ...(torque === undefined ? {} : {torque})}]};
    const receipt = world.step([], options);
    const after = sample();
    const accepted = receipt.wrenches?.find((w) => w.body === BODY);
    const report = {unit: 'J', fromTick: receipt.tick - 1, toTick: receipt.tick,
      before, after, appliedForce: accepted?.force ?? [...zero]};
    if (!before || !after) {
      return {...report, hostForceWorkJ: null, subtotalChangeJ: null, residualJ: null,
        unknown: ['missing-body']};
    }
    if (before.tick + 1 !== after.tick || after.tick !== receipt.tick ||
        (accepted && accepted.atTick !== before.tick)) throw new Error('inconsistent fixture tick');
    const displacement = after.centerOfMass.map((v, i) => v - before.centerOfMass[i]);
    const hostForceWorkJ = dot(report.appliedForce, displacement);
    const subtotalChangeJ = after.measuredSubtotalJ - before.measuredSubtotalJ;
    const unknown = [];
    // Exclude floor proximity and overly fast motion. With the known mass and
    // wrench bounds, clearance > this conservative single-tick travel bound
    // avoids treating a floor contact as airborne.
    const maxTravel = DT * Math.max(norm(before.linearVelocity), norm(after.linearVelocity)) +
      DT ** 2 * (-gravityY + norm(report.appliedForce) / before.mass);
    if (Math.min(before.centerOfMass[1], after.centerOfMass[1]) <= RADIUS + Math.max(.05, maxTravel)) {
      unknown.push('contact-work');
    }
    if (norm(accepted?.torque ?? zero) !== 0 || norm(before.angularVelocity) !== 0 ||
        norm(after.angularVelocity) !== 0) unknown.push('rotation-or-torque-work');
    return {...report, hostForceWorkJ, subtotalChangeJ,
      residualJ: unknown.length === 0 ? subtotalChangeJ - hostForceWorkJ : null, unknown};
  }
  return Object.freeze({sample, step, checkpoint: () => world.checkpoint(), dispose: () => world.dispose()});
}
