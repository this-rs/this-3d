// Safe, fixed-law hydrostatic comparison. No time evolution or user-supplied code.
export const DEFAULT_DATUM = Object.freeze({
  leftDepth: 0.63,
  rightDepth: 0.21,
  width: 1.2,
  gateHeight: 1,
  panelCount: 4,
  density: 1000,
  gravity: 9.81,
});

function objectData(source, keys, label) {
  if (!source || (Object.getPrototypeOf(source) !== Object.prototype &&
      Object.getPrototypeOf(source) !== null)) throw new TypeError('Invalid ' + label);
  const descriptors = Object.getOwnPropertyDescriptors(source);
  const values = Object.create(null);
  for (const key of Reflect.ownKeys(descriptors)) {
    if (!keys.includes(key) || !Object.hasOwn(descriptors[key], 'value')) {
      throw new TypeError('Invalid ' + label + ' field');
    }
    values[key] = descriptors[key].value;
  }
  return values;
}

const finiteIn = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;
const index = (x) => Number.isSafeInteger(x) && x >= 0 && x <= 1_000_000;
const validRevision = (x) => index(x) ||
  typeof x === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(x);
const productionLaws = ['midpoint', 'integrated'];

function validateDatum(raw) {
  const values = {...DEFAULT_DATUM, ...objectData(raw, Object.keys(DEFAULT_DATUM), 'datum')};
  if (!finiteIn(values.gateHeight, 0.05, 20) ||
      !finiteIn(values.leftDepth, 0, values.gateHeight) ||
      !finiteIn(values.rightDepth, 0, values.gateHeight) ||
      !finiteIn(values.width, 0.05, 20) ||
      !finiteIn(values.density, 100, 2_000) ||
      !finiteIn(values.gravity, 0.1, 30) ||
      !Number.isInteger(values.panelCount) || !finiteIn(values.panelCount, 1, 128)) {
    throw new RangeError('Datum outside bounded hydrostatic experiment');
  }
  // Canonical zero for an exact, serializable receipt.
  for (const key of ['leftDepth', 'rightDepth']) values[key] += 0;
  return Object.freeze(values);
}

function sideForce(depth, d, law) {
  const dz = d.gateHeight / d.panelCount;
  let wetIntegral = 0;
  for (let k = 0; k < d.panelCount; k++) {
    const bottom = k * dz;
    if (law === 'midpoint') {
      // One sample for the entire panel, even if the free surface cuts it.
      wetIntegral += dz * Math.max(0, depth - (bottom + dz / 2));
    } else {
      // Integrate the linear pressure only across the wet part of the panel.
      const wet = Math.max(0, Math.min(depth - bottom, dz));
      wetIntegral += wet * (depth - bottom - wet / 2);
    }
  }
  return d.density * d.gravity * d.width * wetIntegral + 0;
}

function measured(datum, law, oracle, tolerance) {
  let leftForceN = sideForce(datum.leftDepth, datum, law);
  const rightForceN = sideForce(datum.rightDepth, datum, law);
  if (law === 'invalid-negative') leftForceN = -Math.max(1, leftForceN);
  const netForceN = leftForceN - rightForceN + 0;
  const errorN = Math.max(Math.abs(leftForceN - oracle.leftForceN),
    Math.abs(rightForceN - oracle.rightForceN), Math.abs(netForceN - oracle.netForceN));
  return Object.freeze({law, leftForceN, rightForceN, netForceN, errorN,
    withinTolerance: errorN <= tolerance, admissible: leftForceN >= 0 && rightForceN >= 0});
}

export function compareGatePressure(input) {
  const {revision, atTick = 0, baseline = 'midpoint', candidate = 'integrated',
    datum: raw = {}} = objectData(input, ['revision', 'atTick', 'baseline', 'candidate', 'datum'], 'request');
  if (!validRevision(revision) || !index(atTick)) throw new RangeError('Invalid revision or tick');
  if (!productionLaws.includes(baseline) ||
      !(productionLaws.includes(candidate) || candidate === 'invalid-negative')) {
    throw new RangeError('Unknown pressure law');
  }
  const datum = validateDatum(raw);
  // Trusted independent closed-form result: area under the triangular linear
  // pressure profile, from the common bottom datum to each free surface.
  const oracleScale = 0.5 * datum.density * datum.gravity * datum.width;
  const leftForceN = oracleScale * datum.leftDepth ** 2;
  const rightForceN = oracleScale * datum.rightDepth ** 2;
  const oracle = Object.freeze({leftForceN, rightForceN,
    netForceN: leftForceN - rightForceN + 0});
  const toleranceN = Math.max(1e-8, 1e-12 * Math.max(leftForceN, rightForceN));
  const baselineResult = measured(datum, baseline, oracle, toleranceN);
  const candidateResult = measured(datum, candidate, oracle, toleranceN);
  const errorImprovementN = baselineResult.errorN - candidateResult.errorN;
  const reason = !candidateResult.admissible ? 'negative-side-force'
    : !candidateResult.withinTolerance ? 'oracle-error'
    : 'oracle-verified';
  return Object.freeze({schema: 'lock-gate-pressure/1', revision: typeof revision === 'number' ? revision + 0 : revision,
    atTick: atTick + 0, datum, oracle,
    baseline: baselineResult, candidate: candidateResult,
    acceptance: Object.freeze({accepted: reason === 'oracle-verified', reason, toleranceN,
      errorImprovementN})});
}
