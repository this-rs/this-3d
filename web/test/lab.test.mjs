import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {runPairedExperiment,runTrial,replayTrial} from '@this-rs/3d/lab';
import {experiment} from '../examples/world-ablation.mjs';

test('seed-paired experiment changes only the supplied sensor and records matched replay',async()=>{
  let constructed=0;
  const result=await runPairedExperiment({...experiment,seeds:[1,2,3],policy:options=>{
    constructed++;return experiment.policy(options);
  }},{capture:true});
  equal(constructed,6);
  for(const p of result.pairs){
    equal(p.baseline.seed,p.variant.seed);
    deepEqual(p.baseline.trace[0].commands[0].move,[-1,0]);
    deepEqual(p.variant.trace[0].commands[0].move,[0,0]);
    ok(p.deltas.targetDistance>0.25);
    deepEqual(await replayTrial(experiment.source,p.baseline),{matched:true,tick:18});
  }
  const changed=structuredClone(result.pairs[0].baseline);changed.trace[2].events[0].blocked=true;
  deepEqual(await replayTrial(experiment.source,changed),{matched:false,tick:3});
});
test('controller sees only its actor and cancellation stops an episode',async()=>{
  const aborter=new AbortController();
  await rejects(runTrial({...experiment,seed:1,policy:()=>o=>{
    deepEqual(Object.keys(o).sort(),['self','tick','visible']);
    equal(o.self.id,'pilot');
    aborter.abort();
    return [1,0];
  }},{signal:aborter.signal}),e=>e.name==='AbortError');
});

test('negative control: a sensor-blind controller produces the same trajectory in both arms',async()=>{
  const result=await runPairedExperiment({...experiment,seeds:[4,10],policy:()=>()=>[0,-1]},{capture:true});
  for(const p of result.pairs){
    deepEqual(p.baseline.trace,p.variant.trace);
    equal(p.deltas.targetDistance,0);
    equal(p.deltas.blocked,0);
  }
});
