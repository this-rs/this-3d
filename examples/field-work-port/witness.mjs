// Discrete linear two-cell field and oscillator, with a work-conjugate port.
const weights = [1 / 4, 3 / 4];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const stiffness = ([a, b]) => [2 * a - b, 3 * b - a];
const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const coordinate = (n) => finite(n) && Math.abs(n) <= 1000;
const tuple = (a) => Array.isArray(a) && a.length === 2 && coordinate(a[0]) && coordinate(a[1]);
const normalize = (n) => n + 0;
const fieldEnergy = ({x, v}) => (
  v[0] ** 2 + 2 * v[1] ** 2 + dot(x, stiffness(x))
) / 2;
const oscillatorEnergy = ({x, v}) => (3 * v ** 2 + 4 * x ** 2) / 2;
const cloneField = ({x, v}) => ({x: x.map(normalize), v: v.map(normalize)});
const cloneOscillator = ({x, v}) => ({x: normalize(x), v: normalize(v)});
const validField = (s) => tuple(s?.x) && tuple(s?.v);
const validOscillator = (s) => coordinate(s?.x) && coordinate(s?.v);

function stageField({x, v}, midpoint, dt) {
  const section = cloneField({x: x.map((n, i) => n + dt * midpoint[i]),
    v: v.map((n, i) => 2 * midpoint[i] - n)});
  if (!validField(section)) throw new RangeError('field admission rejected');
  return section;
}

function stageOscillator({x, v}, midpoint, dt, maxDisplacement) {
  const section = cloneOscillator({x: x + dt * midpoint, v: 2 * midpoint - v});
  if (!validOscillator(section) || Math.abs(section.x) > maxDisplacement) {
    throw new RangeError('oscillator admission rejected');
  }
  return section;
}

/**
 * A reversible, explicitly synthetic port law:
 *   force on field = transpose(weights) * (-coupling * oscillator velocity)
 *   force on oscillator = coupling * weighted field velocity
 * Midpoint evaluates both velocities at the same instant.
 */
export function createFieldWorkWitness({dt, coupling, field, oscillator}, checkpoint) {
  if (!finite(dt) || dt <= 0 || dt > 1 || !finite(coupling) || Math.abs(coupling) > 100 ||
      !validField(field) || !validOscillator(oscillator)) {
    throw new RangeError('invalid witness configuration');
  }
  const startingField = cloneField(field);
  const startingOscillator = cloneOscillator(oscillator);
  const startFieldEnergy = fieldEnergy(startingField);
  const startOscillatorEnergy = oscillatorEnergy(startingOscillator);
  const energyScale = Math.max(1, startFieldEnergy + startOscillatorEnergy);
  const manifest = JSON.stringify(['field-work/1', dt, coupling, startingField, startingOscillator]);

  const tau = dt / 2;
  const off = -(tau ** 2);
  const a = 1 + 2 * tau ** 2;
  const d = 2 + 3 * tau ** 2;
  const determinant = a * d - off ** 2;
  const invertField = ([x, y]) => [(d * x - off * y) / determinant, (a * y - off * x) / determinant];
  const port = weights.map((w) => tau * coupling * w);
  const z = invertField(port);
  const schur = 3 + 4 * tau ** 2 + dot(port, z);

  let state = {tick: 0, field: startingField, oscillator: startingOscillator,
    fieldWork: 0, oscillatorWork: 0, peakStepResidual: 0};
  if (checkpoint !== undefined) {
    const s = checkpoint;
    if (s?.manifest !== manifest || !Number.isInteger(s.tick) || s.tick < 0 || s.tick > 100000 ||
        !validField(s.field) || !validOscillator(s.oscillator) ||
        ![s.fieldWork, s.oscillatorWork, s.peakStepResidual].every(finite) ||
        s.peakStepResidual < 0 || s.peakStepResidual > 128 * Number.EPSILON * energyScale) {
      throw new RangeError('incompatible checkpoint');
    }
    const cap = 512 * Number.EPSILON * Math.max(1, s.tick) * energyScale;
    if (Math.abs(fieldEnergy(s.field) - startFieldEnergy - s.fieldWork) > cap ||
        Math.abs(oscillatorEnergy(s.oscillator) - startOscillatorEnergy - s.oscillatorWork) > cap ||
        Math.abs(s.fieldWork + s.oscillatorWork) > cap) {
      throw new RangeError('incompatible checkpoint work ledger');
    }
    state = {tick: s.tick, field: cloneField(s.field), oscillator: cloneOscillator(s.oscillator),
      fieldWork: s.fieldWork, oscillatorWork: s.oscillatorWork, peakStepResidual: s.peakStepResidual};
  }

  function snapshot() {
    return {manifest, ...state, field: cloneField(state.field), oscillator: cloneOscillator(state.oscillator)};
  }

  function advance(expectedTick, {maxDisplacement = Infinity} = {}) {
    if (expectedTick !== state.tick) throw new RangeError('stale tick');
    if (typeof maxDisplacement !== 'number' || !(maxDisplacement >= 0)) {
      throw new RangeError('invalid oscillator displacement limit');
    }
    if (state.tick === 100000) throw new RangeError('tick budget exceeded');

    // Eliminate the two field midpoint velocities using their symmetric 2x2
    // block. The scalar Schur pivot is positive for either coupling sign.
    const restoring = stiffness(state.field.x);
    const b = invertField([state.field.v[0] - tau * restoring[0],
      2 * state.field.v[1] - tau * restoring[1]]);
    const coarse = (3 * state.oscillator.v - 4 * tau * state.oscillator.x + dot(port, b)) / schur;
    const fine = b.map((n, i) => n - z[i] * coarse);
    const field = stageField(state.field, fine, dt);
    const oscillator = stageOscillator(state.oscillator, coarse, dt, maxDisplacement);

    const fieldForce = weights.map((w) => -coupling * coarse * w);
    const oscillatorForce = coupling * dot(weights, fine);
    const fieldWork = dt * dot(fieldForce, fine);
    const oscillatorWork = dt * oscillatorForce * coarse;
    const fieldChange = fieldEnergy(field) - fieldEnergy(state.field);
    const oscillatorChange = oscillatorEnergy(oscillator) - oscillatorEnergy(state.oscillator);
    const residual = Math.max(Math.abs(fieldWork + oscillatorWork),
      Math.abs(fieldChange - fieldWork), Math.abs(oscillatorChange - oscillatorWork));
    if (!(residual <= 128 * Number.EPSILON * energyScale)) {
      throw new RangeError('discrete work balance rejected');
    }
    const cumulativeField = state.fieldWork + fieldWork;
    const cumulativeOscillator = state.oscillatorWork + oscillatorWork;
    const cumulativeCap = 512 * Number.EPSILON * (state.tick + 1) * energyScale;
    if (Math.abs(fieldEnergy(field) - startFieldEnergy - cumulativeField) > cumulativeCap ||
        Math.abs(oscillatorEnergy(oscillator) - startOscillatorEnergy - cumulativeOscillator) > cumulativeCap ||
        Math.abs(cumulativeField + cumulativeOscillator) > cumulativeCap) {
      throw new RangeError('cumulative work balance rejected');
    }

    state = {tick: state.tick + 1, field, oscillator, fieldWork: cumulativeField,
      oscillatorWork: cumulativeOscillator, peakStepResidual: Math.max(state.peakStepResidual, residual)};
    return {tick: state.tick, fieldForce, oscillatorForce, fieldWork, oscillatorWork,
      fieldChange, oscillatorChange, residual, energy: fieldEnergy(field) + oscillatorEnergy(oscillator)};
  }

  return Object.freeze({advance, snapshot});
}
