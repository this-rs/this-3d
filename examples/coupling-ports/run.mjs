import {createPortWitness} from './coordinator.mjs';

export const config = Object.freeze({
  inventory: Object.freeze({volume: 2, stride: 2, unit: 'mol', initialMoles: 7}),
  concentration: Object.freeze({volume: 5, stride: 3, unit: 'mol', initialMoles: 1}),
  dt: 0.05, conductance: 0.6,
});

if (import.meta.main) {
  const host = createPortWitness(config);
  for (let tick = 0; tick < 20; tick++) host.advance(tick);
  const witness = host.snapshot();
  const elapsedSeconds = witness.fineTick * config.dt;
  const exactDifference = 3.3 * Math.exp(-0.42 * elapsedSeconds);
  const actualDifference = witness.inventory.amountMoles / 2 - witness.concentration.molPerCubicMetre;
  console.log(JSON.stringify({witness, elapsedSeconds, exactDifference, actualDifference,
    differenceError: Math.abs(actualDifference - exactDifference)}, null, 2));
}
