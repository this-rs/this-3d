import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createDecisionScheduler} from '@this-rs/3d/decisions';

function scene({terrain,obstacleHeight,start=0}={}){
  const nodes=[{id:'walker',position:[start,0,0],primitive:{kind:'sphere',radius:.35}}];
  const simulation={actors:[{id:'walker',speed:2}],bodies:[],...(terrain?{terrain}:{})};
  if(obstacleHeight){
    nodes.push({id:'step',position:[1.65,obstacleHeight/2,0],primitive:{kind:'box'}});
    simulation.bodies.push({id:'step',mode:'fixed',shape:{kind:'box',halfExtents:[.2,obstacleHeight/2,1.5]}});
  }
  return {format:'this.world/1',scene:{version:'2',nodes},simulation};
}

test('a contact-only floor does not abort a grounded plan or change replay receipts',async t=>{
  const nearFlatTriangle={vertices:[-24,0,-24,0,0,24,24,0,-24],triangles:[0,1,2]};
  for(const source of [scene(),scene({terrain:nearFlatTriangle})]){
    const world=await createWorld(source);
    t.after(()=>world.dispose());
    const scheduler=createDecisionScheduler(world,{maxPlanTicks:120});
    equal(scheduler.begin('walker').submit({move:[1,0],ticks:120}).status,'queued');
    let replay,completion;
    try{
      for(let i=0;i<120;i++){
        const {receipt,decisions}=scheduler.step();
        const event=receipt.events[0];
        equal(event.blocked,false,`unexpected obstruction on flat floor at tick ${receipt.tick}`);
        equal(event.grounded,true);
        ok(Math.abs(event.position[1]-.57)<.03);
        equal(receipt.commands.length,1);
        completion=decisions[0];
        if(replay)deepEqual(replay.step(receipt.commands),receipt);
        if(receipt.tick===60)replay=await createWorld(source,{snapshot:world.checkpoint()});
      }
      equal(completion?.reason,'completed');
      ok(Math.abs(world.pose('walker').position[0]-4)<.02);
      deepEqual(replay.checkpoint(),world.checkpoint());
    }finally{replay?.dispose();}
  }
});

test('walls are still obstructing and a low ledge is still solved as geometry',async t=>{
  for(const height of [1,.18]){
    const world=await createWorld(scene({obstacleHeight:height}));t.after(()=>world.dispose());
    const walker=world.actor('walker');
    const events=[];
    for(let i=0;i<120;i++)events.push(world.step([walker.intent([1,0],world.tick)]).events[0]);
    const first=events.find(event=>event.blocked);
    ok(first&&first.position[0]>.9&&first.position[0]<1.45,'contact must still constrain motion');
    if(height===1)ok(world.pose('walker').position[0]<1.2,'cannot walk through the wall');
    else{
      ok(events.some(({position:[x,y]})=>x>1.49&&x<1.78&&y>.72),'actor must rise onto the ledge');
      ok(world.pose('walker').position[0]>2.5,'can continue after traversing the ledge');
    }
  }
});

test('an actor drops under gravity after stepping beyond the floor edge',async t=>{
  const world=await createWorld(scene({start:11.2}));t.after(()=>world.dispose());
  const walker=world.actor('walker');
  let last;
  for(let i=0;i<120;i++)last=world.step([walker.intent([1,0],world.tick)]).events[0];
  equal(last.grounded,false);
  ok(last.position[0]>14&&last.position[1]<-1);
});
