import test from 'node:test';
import {deepEqual,ok} from 'node:assert/strict';
import {assertRawStaleRejection,runDecisionWorldWitness} from '../examples/decision-world-witness.mjs';

test('a suspended host delay does not change the accepted physics trace',async()=>{
  const {displacementMetres,...trace}=await runDecisionWorldWitness();
  deepEqual(trace,{
    simulatedHostWaitMs:2000,observedTick:0,acceptedCommands:120,finalTick:120,
    restoredAtTick:60,identicalControlAndReplay:true,
  });
  ok(Math.abs(displacementMetres-4)<.02);
});

test('direct World step rejects raw stale observation input without mutation',assertRawStaleRejection);
