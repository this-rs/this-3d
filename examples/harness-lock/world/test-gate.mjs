import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {createGateHost} from './gate-host.mjs';

const host=await createGateHost();
try {
  const initial=host.snapshot();
  const request={baseRevision:0,id:'ecluse',behavior:'raise-on-sensor'};
  await rejects(host.experiment(),/commit/);
  await rejects(host.preview({...request,id:'other'}),/Only ecluse/);
  await rejects(host.preview({...request,behavior:'remove'}),/Only ecluse/);
  await rejects(host.preview({...request,anything:{}}),/Expected only/);
  const a=await host.preview(request), b=await host.preview(request);
  equal(a.proposal,b.proposal);
  deepEqual(host.snapshot(),initial);
  a.scene.nodes.find(n=>n.id==='ecluse').position[0]=999;
  a.collider.shape.halfExtents[0]=999;
  await rejects(host.commit({baseRevision:1,proposal:b.proposal}),/stale/);
  await rejects(host.commit({baseRevision:0,proposal:'unapproved'}),/unknown/);
  deepEqual(host.snapshot(),initial);
  const accepted=await host.commit({baseRevision:0,proposal:b.proposal});
  equal(accepted.revision,1);
  equal(accepted.worldTick,0);
  deepEqual(accepted.scene,b.scene);
  equal(accepted.behavior,'raise-on-sensor');
  equal(accepted.scene.nodes.find(n=>n.id==='ecluse').position[0],0);
  accepted.scene.nodes.length=0;
  await rejects(host.commit({baseRevision:0,proposal:b.proposal}),/stale/);
  await rejects(host.commit({baseRevision:1,proposal:b.proposal}),/unknown/);
  await rejects(host.preview({...request,baseRevision:1}),/already exists/);
  const saved=host.snapshot();
  deepEqual(saved.scene,b.scene);
  const binding={revision:saved.revision,documentHash:saved.documentDigest};
  await rejects(host.experiment({...binding,revision:0}),/stale revision/);
  await rejects(host.experiment({...binding,documentHash:'wrong'}),/stale document/);
  const run=await host.experiment(binding);
  equal(run.triggerTick,22);
  equal(run.treatment.passageTick,86);
  equal(run.control.passageTick,null);
  equal(run.verification.matchingPrefix,true);
  equal(run.verification.documentDigest,saved.documentDigest);
  equal(run.control.frames.length,150);
  equal(run.treatment.frames.length,150);
  ok(run.divergence.finalBuoyDeltaX>4);
  ok(Math.abs(run.treatment.frames.at(-1).gate.position[1]-1.65)<1e-6);
  equal(run.control.frames[21].receipt.sensorEvents[0].kind,'enter');
  deepEqual(await host.experiment(binding),run);
  deepEqual(host.snapshot(),saved);
  console.log(JSON.stringify({triggerTick:run.triggerTick,passageTick:run.treatment.passageTick,
    controlX:run.control.finalBuoyX,treatmentX:run.treatment.finalBuoyX,...run.verification}));
} finally {host.dispose();}

const miss=await createGateHost({sensorMiss:true});
try {
  const draft=await miss.preview({baseRevision:0,id:'ecluse',behavior:'raise-on-sensor'});
  const committed=await miss.commit({baseRevision:0,proposal:draft.proposal});
  const run=await miss.experiment({revision:committed.revision,documentHash:committed.documentDigest});
  equal(run.triggerTick,null);
  equal(run.treatment.passageTick,null);
  equal(run.verification.configuredLiftTicks,0);
  deepEqual(run.control,run.treatment);
  deepEqual(miss.snapshot(),committed);
  console.log(JSON.stringify({miss:true,triggerTick:run.triggerTick,receiptDigest:run.verification.receiptDigest}));
} finally {miss.dispose();}
