import test from 'node:test';
import {deepEqual,ok,rejects} from 'node:assert/strict';
import {admitFixture,profileCeilings,sampleFixture} from '../examples/asset-first-visible/fixture.mjs';

test('heterogeneous first-visible fixture is content-pinned with explicit decode ceilings',async()=>{
  const fixture=sampleFixture(),{workload}=await admitFixture(fixture);
  deepEqual(workload,{
    instances:16,triangles:51208,decodedBytes:1317712,texturePixels:65552,pngDecodes:8,
    approvedIds:['capsule','spire','reactor','stone','wave-cloth','small-banner'],archiveBytes:465348,
  });
  ok(workload.decodedBytes<=profileCeilings.decodedBytes);
  await rejects(admitFixture(fixture,{...profileCeilings,decodedBytes:workload.decodedBytes-1}),/admission ceiling: decodedBytes/);
  await rejects(admitFixture(fixture,{...profileCeilings,texturePixels:workload.texturePixels-1}),/admission ceiling: texturePixels/);
});
