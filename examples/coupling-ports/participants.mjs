// Each adapter has its own representation and accepts a pure, staged transition.
// No participant owns a hidden mutable resource or runs a commit callback.
const MAX = 1e6;
export const validAmount = (value) => Number.isFinite(value) && value >= 0 && value <= MAX;
const validCount = (value) => Number.isSafeInteger(value) && value >= 0;

function descriptor(id, spec) {
  const {volume, stride, unit, initialMoles} = spec;
  if (!validAmount(volume) || volume === 0 || !validAmount(initialMoles) ||
      !Number.isInteger(stride) || stride < 1 || stride > 64 || typeof unit !== 'string') {
    throw new RangeError('invalid reservoir descriptor');
  }
  return Object.freeze({id, volume, stride, unit, initialMoles: initialMoles + 0});
}

function verifyClock(state, expectedSamples) {
  if (!validCount(state?.samples) || state.samples !== expectedSamples) {
    throw new RangeError('invalid participant clock');
  }
}

function integrate(previous, packets, stride, apply) {
  let staged = previous;
  let batch = 0;
  let samples = 0;
  for (let i = 0; i < packets.length; i++) {
    batch += packets[i];
    if ((i + 1) % stride !== 0) continue;
    staged = apply(staged, batch);
    batch = 0;
    samples++;
  }
  if (packets.length % stride !== 0) throw new RangeError('incomplete participant stride');
  return {staged, samples};
}

export function molarInventory(spec) {
  const port = descriptor('inventory', spec);
  const initial = () => ({amountMoles: port.initialMoles, samples: 0});
  function read(state, expectedSamples) {
    verifyClock(state, expectedSamples);
    if (!validAmount(state.amountMoles)) throw new RangeError('invalid inventory');
    return state.amountMoles;
  }
  function prepare(state, packets) {
    const {staged, samples} = integrate(state.amountMoles, packets, port.stride, (amount, delta) => {
      const result = amount + delta;
      if (!validAmount(result)) throw new RangeError('inventory admission rejected');
      return result;
    });
    return {amountMoles: staged + 0, samples: state.samples + samples};
  }
  return Object.freeze({port, initial, read, prepare});
}

export function concentrationReservoir(spec) {
  const port = descriptor('concentration', spec);
  const initial = () => ({molPerCubicMetre: port.initialMoles / port.volume, samples: 0});
  function read(state, expectedSamples) {
    verifyClock(state, expectedSamples);
    if (!Number.isFinite(state.molPerCubicMetre) || state.molPerCubicMetre < 0 ||
        !validAmount(state.molPerCubicMetre * port.volume)) {
      throw new RangeError('invalid concentration');
    }
    return state.molPerCubicMetre * port.volume;
  }
  function prepare(state, packets, {maxConcentration}) {
    const {staged, samples} = integrate(
      state.molPerCubicMetre, packets, port.stride, (concentration, moles) => {
        const result = concentration + moles / port.volume;
        if (!Number.isFinite(result) || result < 0 || result > maxConcentration ||
            !validAmount(result * port.volume)) {
          throw new RangeError('concentration admission rejected');
        }
        return result;
      });
    return {molPerCubicMetre: staged + 0, samples: state.samples + samples};
  }
  return Object.freeze({port, initial, read, prepare});
}
