import {createFieldWorkWitness} from './witness.mjs';

export const config = Object.freeze({dt: 0.05, coupling: 2,
  field: Object.freeze({x: Object.freeze([0, 0]), v: Object.freeze([1, 0])}),
  oscillator: Object.freeze({x: 0, v: 0})});

if (import.meta.main) {
  const host = createFieldWorkWitness(config);
  let receipt;
  let maxEnergyDrift = 0;
  let maxOscillatorEnergyGain = 0;
  for (let tick = 0; tick < 240; tick++) {
    receipt = host.advance(tick);
    maxEnergyDrift = Math.max(maxEnergyDrift, Math.abs(receipt.energy - 0.5));
    maxOscillatorEnergyGain = Math.max(maxOscillatorEnergyGain, host.snapshot().oscillatorWork);
  }
  console.log(JSON.stringify({final: host.snapshot(), lastReceipt: receipt,
    maxEnergyDrift, maxOscillatorEnergyGain}, null, 2));
}
