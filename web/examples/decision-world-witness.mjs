import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createWorld} from '@this-rs/3d/world';
import {createDecisionScheduler} from '@this-rs/3d/decisions';

const PLAN_TICKS=120;
const HALF=60;
const DECISION_DELAY_MS=2000;
const source={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'walker',position:[0,2,0],primitive:{kind:'sphere',radius:.35}},
    {id:'marker',position:[6,2.5,0],primitive:{kind:'sphere',radius:.15}},
  ]},
  simulation:{    gravity:[0,0,0],
    actors:[{id:'walker',speed:2,sight:10}],
    bodies:[{id:'marker',mode:'fixed',shape:{kind:'sphere',radius:.15}}],
  },
};

async function runPlan({delayMs}){
  const world=await createWorld(source);
  try{
    const scheduler=createDecisionScheduler(world,{maxPlanTicks:PLAN_TICKS});
    const ticket=scheduler.begin('walker');
    const before=ticket.observation;
    equal(before.tick,0);
    ok(before.visible.some(({id})=>id==='marker'));

    // Fake host clock and explicit response gate, not a simulator tick or a wall sleep.
    // The host chooses not to call scheduler.step() during this interval.
    let hostMillis=0,release,submitted;
    const controller=new Promise(resolve=>{release=resolve;});
    const response=controller.then(plan=>{submitted=ticket.submit(plan);return submitted;});
    const suspended=world.checkpoint();
    if(delayMs){
      hostMillis+=delayMs;
      await Promise.resolve();
      equal(submitted,undefined);
      equal(world.tick,0);
      deepEqual(world.checkpoint(),suspended);
      deepEqual(world.journal(),[]);
    }
    release({move:[1,0],target:'marker',ticks:PLAN_TICKS});
    const queued=await response;
    deepEqual([queued.status,queued.observedAt,queued.validatedAt],['queued',0,0]);
    equal(world.tick,0);

    const receipts=[],decisions=[queued];
    let halfway;
    for(let i=0;i<PLAN_TICKS;i++){
      const {receipt,decisions:events}=scheduler.step();
      deepEqual(receipt.commands,[{actor:'walker',observedAt:i,move:[1,0]}]);
      equal(receipt.tick,i+1);
      decisions.push(...events);
      receipts.push(receipt);
      if(receipt.tick===HALF)halfway=world.checkpoint();
    }
    const after=world.actor('walker').observe();
    equal(after.tick,PLAN_TICKS);
    ok(after.visible.some(({id})=>id==='marker'));
    const [dx,dy,dz]=after.self.position.map((v,i)=>v-before.self.position[i]);
    ok(Math.abs(dx-4)<.02 && Math.abs(dy)<.02 && Math.abs(dz)<.02,
      `expected four metres of +X motion, got [${dx}, ${dy}, ${dz}]`);
    deepEqual(decisions.map(({status,reason,validatedAt})=>[status,reason,validatedAt]),[
      ['queued',undefined,0],['committed',undefined,0],['stopped','completed',120],
    ]);
    deepEqual(receipts,world.journal());
    const final=world.checkpoint();
    // A completed plan must not silently issue any more commands.
    deepEqual(scheduler.step().receipt.commands,[]);
    return {hostMillis,before,after,receipts,decisions,halfway,final};
  }finally{world.dispose();}
}

async function replayAccepted({receipts,halfway,after,final}){
  let replay=await createWorld(source);
  try{
    // Do not call the scheduler, re-run the controller or alter observedAt.
    for(const expected of receipts.slice(0,HALF)){
      deepEqual(replay.step(expected.commands),expected);
    }
    const saved=replay.checkpoint();
    deepEqual(saved,halfway);
    replay.dispose();
    replay=await createWorld(source,{snapshot:saved});
    equal(replay.tick,HALF);
    for(const expected of receipts.slice(HALF)){
      deepEqual(replay.step(expected.commands),expected);
    }
    deepEqual(replay.actor('walker').observe(),after);
    deepEqual(replay.checkpoint(),final);
  }finally{replay.dispose();}
}

export async function assertRawStaleRejection(){
  const world=await createWorld(source);
  try{
    const walker=world.actor('walker');
    const raw=walker.intent([1,0],walker.observe().tick);
    world.step();
    const before=world.checkpoint(),journal=world.journal();
    throws(()=>world.step([raw]),/Invalid or stale actor command/);
    equal(world.tick,1);
    equal(raw.observedAt,0);
    deepEqual(world.checkpoint(),before);
    deepEqual(world.journal(),journal);
  }finally{world.dispose();}
}

export async function runDecisionWorldWitness(){
  const delayed=await runPlan({delayMs:DECISION_DELAY_MS});
  const control=await runPlan({delayMs:0});
  const {hostMillis,...result}=delayed;
  const {hostMillis:controlMillis,...reference}=control;
  equal(hostMillis,2000);equal(controlMillis,0);
  deepEqual(result,reference);
  await replayAccepted(result);
  return {
    simulatedHostWaitMs:hostMillis,observedTick:result.before.tick,acceptedCommands:result.receipts.length,
    finalTick:result.after.tick,restoredAtTick:HALF,identicalControlAndReplay:true,
    displacementMetres:result.after.self.position[0]-result.before.self.position[0],
  };
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const result=await runDecisionWorldWitness();
  await assertRawStaleRejection();
  console.log(JSON.stringify({...result,rawStaleRejected:true}));
}
