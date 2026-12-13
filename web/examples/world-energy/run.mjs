import {makeSphereTrial} from './trial.mjs';

const trial = await makeSphereTrial();
try {
  const first = trial.sample();
  let totalWork = 0;
  let peakResidual = 0;
  let last;
  for (let i = 0; i < 24; i++) {
    last = trial.step({force: [6, 0, 0]});
    if (last.residualJ === null) throw new Error('demonstration left free-flight scope');
    totalWork += last.hostForceWorkJ;
    peakResidual = Math.max(peakResidual, Math.abs(last.residualJ));
  }
  console.log(JSON.stringify({unit: 'J', start: first.tick, end: last.toTick,
    massKg: first.mass, totalWork, measuredSubtotalChange: last.after.measuredSubtotalJ - first.measuredSubtotalJ,
    cumulativeResidual: last.after.measuredSubtotalJ - first.measuredSubtotalJ - totalWork,
    peakResidual}, null, 2));
} finally {
  trial.dispose();
}
