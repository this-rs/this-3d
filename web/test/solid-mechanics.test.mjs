import {deepEqual, equal, ok} from 'node:assert/strict';
import test from 'node:test';
import {solidMechanics} from '../examples/solid-mechanics.mjs';

test('world meets independent physical references and bounded stability checks',async()=>{
  const report=await solidMechanics();
  equal(report.format,'this-3d.solid-mechanics/1');
  equal(report.stepHz,60);
  const expected={
    drop:['freeFallAtHalfSecond','firstReboundApex'],
    thinWall:['unobstructedFirstTick','maxWallPenetration','finalCentreAgainstWall'],
    incline:['frictionlessDisplacement','frictionlessNormalMaxDrift','highFrictionMaxDrift'],
    stack:['finalPeakHeightError','finalPeakLateralDrift','lastSecondPeakTranslation'],
    pendulum:['smallAnglePeriod','maxPivotRadiusDrift','observedDownwardCrossings'],
  };
  deepEqual(Object.keys(report.cases),Object.keys(expected));
  for(const [fixture,metrics] of Object.entries(expected)){
    const found=report.cases[fixture].metrics;
    deepEqual(Object.keys(found),metrics);
    for(const [name,metric] of Object.entries(found))ok(metric.pass,`${fixture}: ${name} = ${JSON.stringify(metric)}`);
  }
  equal(report.pass,true);
});
