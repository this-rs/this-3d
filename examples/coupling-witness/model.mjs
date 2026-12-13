// Isolated inert-tracer protocol witness; not an engine or public package API.
const LIMIT = 1e6;
const positive = (v) => Number.isFinite(v) && v > 0 && v <= LIMIT;
const amount = (v) => Number.isFinite(v) && v >= 0;
const finite = (v, label) => {
  if (!Number.isFinite(v)) throw new RangeError(label);
  return v;
};

export function createCoupling(config, checkpoint) {
  const {leftVolume, rightVolume, conductance, outerSeconds, fineSteps, left: inputLeft, right: inputRight} = config;
  // The trusted JSON format has one zero representation.
  const left = inputLeft === 0 ? 0 : inputLeft;
  const right = inputRight === 0 ? 0 : inputRight;
  if (![leftVolume, rightVolume, conductance, outerSeconds].every(positive) ||
      ![left, right].every((v) => amount(v) && v <= LIMIT) ||
      !Number.isInteger(fineSteps) || fineSteps < 2 || fineSteps > 4096) {
    throw new RangeError('invalid reservoir configuration');
  }
  const fineDt = outerSeconds / fineSteps;
  const weight = fineDt * conductance;
  const alpha = weight * (1 / leftVolume + 1 / rightVolume);
  if (!(alpha > 0 && alpha <= 1)) throw new RangeError('unstable fine step');
  const configuration = JSON.stringify([leftVolume, rightVolume, conductance, outerSeconds, fineSteps, left, right]);
  const total = left + right;
  // Bound checkpoint and clock size independently of requested lifetime.
  const tickCap = Math.floor(LIMIT / fineSteps);
  const tolerance = (fineTick) => 32 * Number.EPSILON * Math.max(1, fineTick) * total;
  const consistent = (a, b, transferred, fineTick) => {
    const budget = tolerance(fineTick);
    return Math.abs(a + b - total) <= budget &&
      Math.abs(left - a - transferred) <= budget &&
      Math.abs(b - right - transferred) <= budget;
  };
  let state = {tick: 0, fineTick: 0, left, right, transferred: 0, residual: 0};
  if (checkpoint !== undefined) {
    const s = checkpoint;
    if (s?.version !== 1 || s.configuration !== configuration ||
        !Number.isInteger(s.tick) || s.tick < 0 || s.tick > tickCap ||
        s.fineTick !== s.tick * fineSteps ||
        ![s.left, s.right].every(amount) ||
        ![s.transferred, s.residual].every(Number.isFinite) ||
        !consistent(s.left, s.right, s.transferred, s.fineTick) ||
        s.residual !== s.left + s.right - total) {
      throw new RangeError('invalid or incompatible checkpoint');
    }
    state = {tick: s.tick, fineTick: s.fineTick, left: s.left, right: s.right,
      transferred: s.transferred, residual: s.residual};
  }

  return Object.freeze({
    snapshot() {
      return {version: 1, configuration, ...state};
    },

    advance(expectedTick, throughputLimit = Infinity) {
      if (expectedTick !== state.tick) throw new RangeError('stale outer tick');
      if (state.tick === tickCap) throw new RangeError('clock budget exceeded');
      if (typeof throughputLimit !== 'number' || !(throughputLimit >= 0)) {
        throw new RangeError('invalid throughput limit');
      }
      let {left: a, right: b, transferred} = state;
      let throughput = 0;
      for (let i = 0; i < fineSteps; i++) {
        const flow = finite(weight * (a / leftVolume - b / rightVolume), 'nonfinite transfer');
        a -= flow;
        b += flow;
        if (![a, b].every(amount)) throw new RangeError('invalid staged amount');
        throughput = finite(throughput + Math.abs(flow), 'nonfinite throughput');
        transferred = finite(transferred + flow, 'nonfinite ledger');
      }
      if (throughput > throughputLimit) throw new RangeError('late throughput rejection');
      const residual = finite(a + b - total, 'nonfinite residual');
      const tick = state.tick + 1;
      if (!consistent(a, b, transferred, tick * fineSteps)) {
        throw new RangeError('conservation budget exceeded');
      }
      state = {tick, fineTick: tick * fineSteps, left: a, right: b, transferred, residual};
      return {tick, fineTick: state.fineTick, seconds: tick * outerSeconds,
        left: a, right: b, throughput, transferred, residual};
    },
  });
}
