import test from 'node:test';
import {deepEqual,equal,rejects,throws} from 'node:assert/strict';
import {createStaging} from '../examples/asset-stage-budget/staging.mjs';

const ceiling={decodedBytes:100,cpuGeometryBytes:96};
const fixture=({load,measure,replace}={})=>{
  const disposed=[],view=id=>({id,dispose(){disposed.push(id);}});
  const stager=createStaging({initial:{view:view('old'),declaredBytes:45},ceiling,estimate:source=>source,
    load:load??(async()=>view('next')),measure:measure??(()=>90),replace:replace??(()=>{})});
  return {stager,disposed,view};
};
test('overlap guard rejects before loader work and releases a measured ceiling violation',async()=>{
  let calls=0;
  const {stager,disposed}=fixture({load:async()=>({dispose(){disposed.push('candidate');}}),measure:()=>{calls++;return 101;}});
  await rejects(stager.prepare(56),/before candidate load/);
  equal(calls,0);
  await rejects(stager.prepare(50),/CPU geometry arrays/);
  equal(calls,1);
  deepEqual(stager.read(),{currentBytes:45,stagedBytes:0,reserved:0});
  deepEqual(disposed,['candidate']);
  stager.close();deepEqual(disposed,['candidate','old']);
});
test('failed handover retains both owned views and commit retires old only after replacement succeeds',async()=>{
  let fail=true;
  const {stager,disposed}=fixture({replace(old,next){
    equal(old.id,'old');equal(next.id,'next');
    if(fail)throw new Error('left original visible');
  }});
  await stager.prepare(50);
  throws(()=>stager.commit(),/original visible/);
  deepEqual(stager.read(),{currentBytes:45,stagedBytes:50,reserved:0});
  deepEqual(disposed,[]);
  fail=false;
  deepEqual(stager.commit(),{currentBytes:50,stagedBytes:0,reserved:0});
  deepEqual(disposed,['old']);
  stager.close();deepEqual(disposed,['old','next']);
});
