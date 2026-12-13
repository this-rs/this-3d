import {createCoupling} from './model.mjs';

const config = {leftVolume: 2, rightVolume: 5, conductance: 0.6,
  outerSeconds: 0.2, fineSteps: 16, left: 7, right: 1};
const run = createCoupling(config);
let end;
for (let t = 0; t < 20; t++) end = run.advance(t);
const rate = config.conductance * (1 / config.leftVolume + 1 / config.rightVolume);
const equilibrium = (config.left + config.right) / (config.leftVolume + config.rightVolume);
const exactLeft = config.leftVolume * (equilibrium +
  (config.left / config.leftVolume - equilibrium) * Math.exp(-rate * end.seconds));
console.log(JSON.stringify({end, exactLeft, leftError: Math.abs(end.left - exactLeft)}, null, 2));
