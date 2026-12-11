import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {firstClearanceDifference,makeClearanceTrace} from '../examples/world-clearance/trace.mjs';

test('a ray-open corridor can be too narrow for a payload, which drives and replays a clear detour',async()=>{
  const direct=await makeClearanceTrace(createWorld);
  equal(direct.pass,true);
  equal(direct.pointRay,null);
  equal(direct.checks[0].name,'straight');
  equal(direct.checks[0].legs[0].id,'gate');
  deepEqual(direct.checks[1].legs.map(leg=>leg?.id??null),[null,'gate',null]);
  equal(direct.selected,'wide-side');
  deepEqual(direct.checks[2].legs,[null,null,null]);
  equal(direct.reached,true);
  ok(direct.frames.length>200&&direct.frames.length<540);
  ok(direct.minimumClearance>.25&&direct.distanceToGoal<.025);
  equal(direct.noOverlap,true);
  ok(direct.frames.every(({receipt})=>receipt.wrenches.length===1&&receipt.wrenches[0].body==='payload'&&
    Math.hypot(...receipt.wrenches[0].force)<=100+1e-10));
  const replay=await makeClearanceTrace(createWorld,{restoreAt:[direct.checkpointTick],
    fromReceipts:direct.frames.map(row=>row.receipt)});
  equal(firstClearanceDifference(direct,replay),null);
  const damaged=structuredClone(direct);
  damaged.frames[3].receipt.wrenches[0].force[0]+=1;
  equal(firstClearanceDifference(direct,damaged).tick,4);
});
