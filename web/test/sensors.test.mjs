import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

function fixture(){
  const nodes=[],bodies=[];
  for(const [lane,z,sensor,filter] of [['trigger',0,true,2],['solid',4,false,2],['filtered',8,true,4]]){
    nodes.push({id:lane,position:[0,2,z],primitive:{kind:'box',width:.4,height:1,depth:1}},
      {id:lane+'-ball',position:[-2,2,z],primitive:{kind:'sphere',radius:.2}});
    bodies.push({id:lane,mode:'fixed',shape:{kind:'box',halfExtents:[.2,.5,.5]},collisionGroups:[1,filter],
      ...(sensor?{sensor:true}:{})},
    {id:lane+'-ball',mode:'dynamic',shape:{kind:'sphere',radius:.2},velocity:[4,0,0],collisionGroups:[2,1]});
  }
  return {format:'this.world/1',scene:{version:'2',nodes},simulation:{gravity:[0,0,0],bodies}};
}

test('sensor is traversable and reports only matched committed overlaps, with exact journal and replay',async()=>{
  const doc=fixture(), world=await createWorld(doc);
  let replay;
  const transitions=[];
  try{
    for(let i=1;i<=60;i++){
      const receipt=world.step();
      for(const entry of receipt.sensorEvents??[])transitions.push({tick:i,...entry});
      if(i===28)replay=await createWorld(doc,{snapshot:world.checkpoint()}); // already inside.
      else if(i>28){
        deepEqual(replay.step(),receipt);
        for(const node of doc.scene.nodes)deepEqual(replay.pose(node.id),world.pose(node.id));
      }
    }
    // h = 1/60s and speed 4m/s. Continuous contact interval for the matching
    // pair is x in [-.4,+.4]. Avoid treating near-boundary f32 tangencies as exact.
    deepEqual(transitions.map(({sensor,body,kind})=>({sensor,body,kind})),[
      {sensor:'trigger',body:'trigger-ball',kind:'enter'},
      {sensor:'trigger',body:'trigger-ball',kind:'exit'},
    ]);
    ok(Math.abs(transitions[0].tick-24)<=1);
    ok(Math.abs(transitions[1].tick-36)<=1);
    for(const id of ['trigger-ball','filtered-ball'])ok(Math.abs(world.pose(id).position[0]-2)<2e-5);
    ok(Math.abs(world.pose('solid-ball').position[0]+.4)<.005);
    deepEqual(world.journal().flatMap(r=>(r.sensorEvents??[]).map(e=>({tick:r.tick,...e}))),transitions);
  }finally{replay?.dispose();world.dispose();}
});

test('one sorted event per sensor/body pair, even for compound targets; despawn yields an exit',async()=>{
  const doc=fixture();
  const zone=doc.scene.nodes.find(n=>n.id==='trigger'), target=doc.scene.nodes.find(n=>n.id==='trigger-ball');
  zone.position=[0,-3.9,0];target.position=[0,-3.9,0];
  const third=doc.simulation.bodies[1];
  third.shape={kind:'compound',parts:[{shape:{kind:'sphere',radius:.08},position:[0,0,-.05]},
    {shape:{kind:'sphere',radius:.08},position:[0,0,.05]}]};
  third.velocity=[0,-3,0];
  doc.scene.nodes.push({id:'alpha',position:[0,-3.9,0],primitive:{kind:'sphere',radius:.2}});
  doc.simulation.bodies.push({id:'alpha',mode:'fixed',sensor:true,collisionGroups:[1,2],shape:{kind:'sphere',radius:.2}});
  const world=await createWorld(doc);
  let replay;
  try{
    const first=world.step();
    deepEqual(first.sensorEvents,[
      {kind:'enter',sensor:'alpha',body:'trigger-ball'},
      {kind:'enter',sensor:'trigger',body:'trigger-ball'},
    ]);
    replay=await createWorld(doc,{snapshot:world.checkpoint()});
    const receipts=[world.step(),world.step()];
    deepEqual([replay.step(),replay.step()],receipts);
    equal(receipts.flatMap(r=>r.despawned).find(d=>d.id==='trigger-ball').reason,'below-world');
    deepEqual(receipts.flatMap(r=>r.sensorEvents??[]),[
      {kind:'exit',sensor:'alpha',body:'trigger-ball'},
      {kind:'exit',sensor:'trigger',body:'trigger-ball'},
    ]);
  }finally{replay?.dispose();world.dispose();}
});

test('strict opt-in rejects invalid sensor definitions and budgets before creating the world',async()=>{
  for(const change of [
    b=>{b.sensor=false;},b=>{b.sensor=null;},b=>{b.mode='kinematic';},
    b=>{b.shape={kind:'compound',parts:[{shape:{kind:'sphere',radius:.1}}]};},
  ]){
    const doc=fixture();change(doc.simulation.bodies[0]);
    await rejects(createWorld(doc),/Sensor requires/);
  }
  const doc=fixture();
  doc.simulation.joints=[{a:'trigger',b:'trigger-ball',anchorA:[0,0,0],anchorB:[0,0,0]}];
  await rejects(createWorld(doc),/Invalid joint/);
  delete doc.simulation.joints;
  for(let i=0;i<15;i++){
    const id='extra'+i;
    doc.scene.nodes.push({id,primitive:{kind:'sphere',radius:.1}});
    doc.simulation.bodies.push({id,mode:'fixed',sensor:true,shape:{kind:'sphere',radius:.1}});
  }
  await rejects(createWorld(doc),/sensor budget/);
});

test('sensor volumes include the interior of large authored boxes and do not obstruct clearance queries',async()=>{
  const doc=fixture();
  // Zone wholly inside the kinematic target's X span (close to no mesh face).
  doc.scene.nodes[1].position=[0,2,0];
  const target=doc.simulation.bodies[1];
  target.mode='kinematic';
  delete target.velocity;
  target.shape={kind:'box',halfExtents:[4,1,1]};
  const world=await createWorld(doc);
  try{
    deepEqual(world.step().sensorEvents,[{kind:'enter',sensor:'trigger',body:'trigger-ball'}]);
  }finally{world.dispose();}
  const traveler=fixture();
  traveler.simulation.bodies=traveler.simulation.bodies.filter(b=>b.id==='trigger');
  traveler.scene.nodes.push({id:'person',position:[-2,1.56,0],primitive:{kind:'sphere',radius:.36}});
  traveler.simulation.actors=[{id:'person',radius:.35,speed:4}];
  const traveling=await createWorld(traveler);
  try{
    equal(traveling.raycast({origin:[-2,2,0],direction:[1,0,0],maxDistance:4}),undefined);
    equal(traveling.sweepSphere({center:[-2,2,0],radius:.2,direction:[1,0,0],maxDistance:4}),undefined);
    deepEqual(traveling.overlapSphere({center:[0,2,0],radius:.1}).hits,[]);
    const person=traveling.actor('person');
    for(let i=0;i<60;i++){
      const receipt=traveling.step([person.intent([1,0],traveling.tick)]);
      equal(receipt.sensorEvents,undefined); // Characters are not sampled as targets.
    }
    ok(traveling.pose('person').position[0]>1.99);
  }finally{traveling.dispose();}
});

test('samples only committed occupancy, not a sensor crossed between ticks',async()=>{
  const doc=fixture();
  doc.scene.nodes[1].position=[-.5,2,0];
  doc.simulation.bodies[1].velocity=[60,0,0];
  const world=await createWorld(doc);
  let replay;
  try{
    replay=await createWorld(doc,{snapshot:world.checkpoint()});
    const first=world.step();
    equal(first.sensorEvents,undefined);
    ok(world.pose('trigger-ball').position[0]>.49);
    deepEqual(replay.step(),first);
  }finally{replay?.dispose();world.dispose();}
});
