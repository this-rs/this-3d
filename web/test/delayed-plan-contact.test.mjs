import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createDecisionScheduler} from '@this-rs/3d/decisions';

const horizon=120;
const restoreAt=30;
const wallLeft=2.2;
const start={id:'walker',position:[0,0,0],primitive:{kind:'sphere',radius:.35}};
const wall={id:'wall',position:[wallLeft+.2,.65,0],primitive:{kind:'box',width:.4,height:1.3,depth:3}};
const worldDocument=withWall=>({
  format:'this.world/1',
  scene:{version:'2',nodes:withWall?[start,wall]:[start]},
  simulation:{
    actors:[{id:'walker',speed:2,sight:10}],
    bodies:withWall?[{id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.2,.65,1.5]}}]:[],
  },
});

async function drive(source,{delay}){
  const world=await createWorld(source);
  try{
    const scheduler=createDecisionScheduler(world,{maxPlanTicks:horizon});
    const ticket=scheduler.begin('walker');
    const before=world.checkpoint();
    let release,pending=true,hostMs=0;
    const response=new Promise(resolve=>{release=resolve;}).then(plan=>{
      pending=false;
      return ticket.submit(plan);
    });
    if(delay){
      hostMs+=2000; // Simulated host time: deliberately don't step the authoritative world.
      await Promise.resolve();
      equal(pending,true);
      deepEqual(world.checkpoint(),before);
      deepEqual(world.journal(),[]);
      deepEqual(world.actor('walker').observe(),ticket.observation);
    }
    release({move:[1,0],ticks:horizon});
    const queued=await response;
    const receipts=[],decisions=[queued];
    let halfway;
    for(let i=0;i<horizon;i++){
      const frame=scheduler.step();
      receipts.push(frame.receipt);
      decisions.push(...frame.decisions);
      if(frame.receipt.tick===restoreAt)halfway=world.checkpoint();
    }
    deepEqual(receipts,world.journal());
    return {hostMs,result:{receipts,decisions,halfway,final:world.checkpoint(),
      after:world.actor('walker').observe()}};
  }finally{world.dispose();}
}

test('one delayed grounded intention stops at a wall and its accepted commands replay',async()=>{
  const source=worldDocument(true);
  const {hostMs,result}=await drive(source,{delay:true});
  equal(hostMs,2000);
  deepEqual(result,(await drive(source,{delay:false})).result);
  const hit=result.receipts.findIndex(({events})=>events.some(e=>e.id==='walker'&&e.blocked));
  ok(hit>=restoreAt && hit<horizon-1,'the wall must be hit after the restore point and before timeout');
  const contact=result.receipts[hit].events.find(e=>e.id==='walker');
  equal(contact.grounded,true);
  ok(contact.position[0]>wallLeft-.5 && contact.position[0]<wallLeft-.2,'the capsule must stop at the wall face');
  deepEqual(result.decisions.map(({status,reason,validatedAt})=>[status,reason,validatedAt]),[
    ['queued',undefined,0],['committed',undefined,0],['stopped','blocked',hit+1],
  ]);
  for(const [i,receipt] of result.receipts.entries()){
    equal(receipt.tick,i+1);
    deepEqual(receipt.commands,i<=hit?[{actor:'walker',observedAt:i,move:[1,0]}]:[]);
  }
  equal(result.after.tick,horizon);
  ok(Math.abs(result.after.self.position[0]-contact.position[0])<.02,'no invisible plan should keep pushing');
  const restored=await createWorld(source,{snapshot:result.halfway});
  try{
    equal(restored.tick,restoreAt);
    for(const frame of result.receipts.slice(restoreAt))deepEqual(restored.step(frame.commands),frame);
    deepEqual(restored.checkpoint(),result.final);
    deepEqual(restored.actor('walker').observe(),result.after);
  }finally{restored.dispose();}

  const free=(await drive(worldDocument(false),{delay:true})).result;
  equal(free.decisions.at(-1)?.reason,'completed');
  equal(free.receipts.filter(r=>r.commands.length).length,horizon);
  ok(Math.abs(free.after.self.position[0]-4)<.02,'without the wall the same plan completes');
});
