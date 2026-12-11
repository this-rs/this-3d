import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {pinnedPrescribedFluid} from '../examples/pinned-prescribed-fluid.mjs';

test('a pinned body responds to offset buoyancy through World and faithfully replays accepted loads',async()=>{
  const report=await pinnedPrescribedFluid();
  equal(report.format,'this-3d.pinned-prescribed-fluid/1');
  equal(report.steps,120);
  equal(report.checkpointTick,40);
  deepEqual(Object.keys(report.metrics),[
    'initialDisplacedVolume','initialHydrostaticForce','initialOffsetTorque',
    'firstPinnedAngularVelocity','firstTangentialVelocity','firstNonPlanarAngularVelocity',
    'maxAnchorSeparation','displacementWithTorque','noFluidControlLateralDrift','forceOnlyControlLateralDrift',
  ]);
  for(const [name,metric] of Object.entries(report.metrics))ok(metric.pass,`${name}: ${JSON.stringify(metric)}`);
  deepEqual(report.replay,{fullReceiptAndPose:true,checkpointReceiptAndPose:true});
  equal(report.pass,true);
});
