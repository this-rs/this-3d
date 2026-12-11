import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {firstDifference,makeTrace} from '../examples/world-conformance/trace.mjs';

test('world trace exercises occlusion, first contact, motion, despawn and restore',async()=>{
  const direct=await makeTrace(createWorld),resumed=await makeTrace(createWorld,{restoreAt:[0,80]});
  equal(firstDifference(direct,resumed),null);
  const {frames}=direct;
  equal(frames.length,120);
  ok(!frames[0].observation.visible.some(p=>p.id==='walker'));
  ok(frames.some(f=>f.receipt.events.some(e=>e.id==='walker'&&e.blocked)));
  ok(frames.some(f=>f.receipt.despawned.some(e=>e.id==='outlier'&&e.reason==='below-world')));
  equal(frames.at(-1).removal.id,'outlier');
  ok(Math.abs(frames.at(-1).poses[3].position[1]-2.2)<1e-6);
  const changed=structuredClone(direct);
  changed.frames[23].poses[0].position[0]+=.001;
  const divergence=firstDifference(direct,changed);
  deepEqual([divergence.tick,divergence.field],[24,'poses']);
});
