import {concentrationReservoir, molarInventory, validAmount} from './participants.mjs';

const MAX_FINE_TICKS = 1e6;
const MAX_WINDOW = 256;
function gcd(a, b) {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}
const finitePositive = (n) => Number.isFinite(n) && n > 0 && n <= 1e6;
const manifestFor = (left, right, dt, conductance) =>
  JSON.stringify({format: 'two-ports/1', ports: [left, right], dt, conductance});

export function createPortWitness({inventory, concentration, dt, conductance}, checkpoint) {
  const left = molarInventory(inventory);
  const right = concentrationReservoir(concentration);
  if (left.port.unit !== 'mol' || right.port.unit !== left.port.unit) {
    throw new RangeError('incompatible exchange units: expected mol on both ports');
  }
  const {stride: l, volume: lv} = left.port;
  const {stride: r, volume: rv} = right.port;
  const window = l / gcd(l, r) * r;
  const weight = dt * conductance;
  const alpha = weight * (1 / lv + 1 / rv);
  if (!finitePositive(dt) || !finitePositive(conductance) || window > MAX_WINDOW ||
      !(alpha > 0 && alpha <= 1)) throw new RangeError('invalid scheduling or fine step');
  const manifest = manifestFor(left.port, right.port, dt, conductance);
  const initialLeft = left.port.initialMoles;
  const initialRight = right.port.initialMoles;
  const initialTotal = initialLeft + initialRight;
  const tolerance = (fineTick) => 64 * Number.EPSILON * Math.max(1, fineTick) * initialTotal;
  function verifyLedger(a, b, transfer, fineTick) {
    const budget = tolerance(fineTick);
    if (!Number.isFinite(transfer) || Math.abs(a + b - initialTotal) > budget ||
        Math.abs(initialLeft - a - transfer) > budget ||
        Math.abs(b - initialRight - transfer) > budget) {
      throw new RangeError('coupling ledger mismatch');
    }
    return a + b - initialTotal;
  }

  let state = {tick: 0, fineTick: 0, inventory: left.initial(), concentration: right.initial(),
    transferredMoles: 0, residualMoles: verifyLedger(
      left.read(left.initial(), 0), right.read(right.initial(), 0), 0, 0)};
  if (checkpoint !== undefined) {
    const s = checkpoint;
    if (s?.manifest !== manifest || !Number.isSafeInteger(s.tick) || s.tick < 0 ||
        s.fineTick !== s.tick * window || s.fineTick > MAX_FINE_TICKS) {
      throw new RangeError('incompatible checkpoint');
    }
    const a = left.read(s.inventory, s.fineTick / l);
    const b = right.read(s.concentration, s.fineTick / r);
    if (s.residualMoles !== verifyLedger(a, b, s.transferredMoles, s.fineTick)) {
      throw new RangeError('invalid checkpoint residual');
    }
    state = {tick: s.tick, fineTick: s.fineTick,
      inventory: {amountMoles: s.inventory.amountMoles, samples: s.inventory.samples},
      concentration: {molPerCubicMetre: s.concentration.molPerCubicMetre,
        samples: s.concentration.samples},
      transferredMoles: s.transferredMoles, residualMoles: s.residualMoles};
  }
  function snapshot() {
    return {manifest, ...state, inventory: {...state.inventory}, concentration: {...state.concentration}};
  }
  function advance(expectedTick, {maxConcentration = Infinity} = {}) {
    if (state.tick !== expectedTick) throw new RangeError('stale outer tick');
    if (typeof maxConcentration !== 'number' || !(maxConcentration >= 0)) {
      throw new RangeError('invalid concentration admission limit');
    }
    const fineTick = state.fineTick + window;
    if (fineTick > MAX_FINE_TICKS) throw new RangeError('clock budget exceeded');
    let a = left.read(state.inventory, state.fineTick / l);
    let b = right.read(state.concentration, state.fineTick / r);
    let transfer = state.transferredMoles;
    const proposals = [];
    // Shared exchange quadrature reads the staged predictor, not stale port samples.
    // The independently represented ports each accept the complete proposal later.
    for (let i = 0; i < window; i++) {
      const flux = weight * (a / lv - b / rv);
      a -= flux;
      b += flux;
      transfer += flux;
      if (!validAmount(a) || !validAmount(b)) throw new RangeError('invalid exchange predictor');
      proposals.push(flux);
    }
    // Phase 1: proposals are pure and owner-local. The second may refuse.
    const first = left.prepare(state.inventory, proposals.map((n) => -n));
    const second = right.prepare(state.concentration, proposals, {maxConcentration});
    const actualA = left.read(first, fineTick / l);
    const actualB = right.read(second, fineTick / r);
    const residualMoles = verifyLedger(actualA, actualB, transfer, fineTick);
    // Phase 2: one publication. No participant can throw after another has committed.
    state = {tick: state.tick + 1, fineTick, inventory: first, concentration: second,
      transferredMoles: transfer, residualMoles};
    return snapshot();
  }
  return Object.freeze({advance, snapshot});
}
