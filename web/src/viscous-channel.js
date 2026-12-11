const MAX_SUBSTEPS = 256;
const MAX_DIFFUSION_NUMBER = .45;
const MAX_SPEED = 1e6;

function requireRange(valid, field) {
  if (!valid) throw new RangeError('Invalid viscous-channel ' + field);
}

function bounded(value, lo, hi) {
  return Number.isFinite(value) && value >= lo && value <= hi;
}

// Fully developed plane flow: a longitudinal speed varying only across a
// fixed gap. Explicit central diffusion, constant acceleration and no slip.
export function createViscousChannel1D(options) {
  const { gap, kinematicViscosity, acceleration = 0, intervals = 32, initialVelocity } = options ?? {};
  requireRange(bounded(gap, 1e-4, 1e3), 'gap');
  requireRange(bounded(kinematicViscosity, 1e-9, 10), 'kinematicViscosity');
  requireRange(bounded(acceleration, -1e3, 1e3), 'acceleration');
  requireRange(Number.isInteger(intervals) && bounded(intervals, 2, 4096), 'intervals');
  const spacing = gap / intervals;
  const rate = kinematicViscosity / spacing ** 2;
  let time = 0, velocity = new Float64Array(intervals + 1);
  if (initialVelocity !== undefined) {
    requireRange((Array.isArray(initialVelocity) || initialVelocity instanceof Float64Array) &&
      initialVelocity.length === velocity.length, 'initialVelocity length');
    for (let i = 0; i <= intervals; i++) {
      const v = initialVelocity[i];
      requireRange(bounded(v, -MAX_SPEED, MAX_SPEED), 'initialVelocity[' + i + ']');
      velocity[i] = v === 0 ? 0 : v;
    }
    requireRange(velocity[0] === 0 && velocity[intervals] === 0, 'stationary no-slip wall velocities');
  }

  function state() {
    return { time, spacing, velocity: velocity.slice() };
  }

  function advance(seconds) {
    requireRange(bounded(seconds, 1e-9, 60), 'duration');
    const end = time + seconds;
    requireRange(Number.isFinite(end) && end > time, 'clock');
    const substeps = Math.max(1, Math.ceil(seconds * rate / MAX_DIFFUSION_NUMBER));
    requireRange(substeps <= MAX_SUBSTEPS, 'diffusion substep budget');
    const dt = seconds / substeps;
    const r = rate * dt;
    const forcing = dt * acceleration;
    let u = velocity;
    let next = new Float64Array(intervals + 1), spare = new Float64Array(intervals + 1);
    for (let step = 0; step < substeps; step++) {
      for (let i = 1; i < intervals; i++) {
        const value = u[i] + r * (u[i - 1] - 2 * u[i] + u[i + 1]) + forcing;
        requireRange(bounded(value, -MAX_SPEED, MAX_SPEED), 'computed velocity bounds');
        next[i] = value;
      }
      u = next;
      [next, spare] = [spare, next];
    }
    velocity = u;
    time = end;
    return { time, substeps };
  }

  return Object.freeze({ state, advance });
}
