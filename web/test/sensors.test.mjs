import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws as assertThrows} from 'node:assert/strict';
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

function transitFixture(){
  const nodes=[{id:'zone',position:[0,2,0],primitive:{kind:'sphere',radius:.25}}];
  const bodies=[{id:'zone',mode:'fixed',sensor:true,transit:'kinematic-sphere',
    shape:{kind:'sphere',radius:.25},collisionGroups:[1,2]}];
  const paths=[];
  for(const [id,z,mask] of [['hit',.49,2],['miss',.51,2],['tangent',.5,2],['filtered',0,4],['end-inside',.1,2]]){
    const from=[-1,2,z],to=[id==='end-inside'?0:1,2,z];
    nodes.push({id,position:from,primitive:{kind:'sphere',radius:.25}});
    bodies.push({id,mode:'kinematic',shape:{kind:'sphere',radius:.25},collisionGroups:[mask,1]});
    paths.push({id,keys:[{tick:0,position:from},{tick:2,position:from},{tick:3,position:to}]});
  }
  return {format:'this.world/1',scene:{version:'2',nodes},simulation:{gravity:[0,0,0],bodies,paths}};
}

test('opt-in transit detects the analytic interior crossing, not near miss/tangency, and replays',async()=>{
  // At both endpoints separation is >=1 m. Closest separation occurs halfway at z=.49/.5/.51 m:
  // strictly inside / exactly tangent / strictly outside the sum of radii .5 m.
  const doc=transitFixture(), original=await createWorld(doc), baselineDoc=structuredClone(doc);
  delete baselineDoc.simulation.bodies[0].transit;
  const baseline=await createWorld(baselineDoc);
  let replay;
  try{
    await rejects(createWorld(doc,{snapshot:baseline.checkpoint()}),/does not match/);
    for(let i=0;i<2;i++)deepEqual(original.step(),baseline.step());
    // Rejected step does not consume an event or change the prior position.
    const checkpoint=original.checkpoint();
    assertThrows(()=>original.step([],{wrenches:[{body:'hit',atTick:2,force:[1,0,0]}]}),/wrench/);
    deepEqual(original.checkpoint(),checkpoint);
    replay=await createWorld(doc,{snapshot:checkpoint});
    const receipt=original.step();
    deepEqual(receipt.sensorEvents,[
      {sensor:'zone',body:'end-inside',kind:'enter'},
      {sensor:'zone',body:'hit',kind:'transit'},
    ]);
    deepEqual(replay.step(),receipt);
    deepEqual(baseline.step().sensorEvents,[{sensor:'zone',body:'end-inside',kind:'enter'}]);
    for(const n of doc.scene.nodes)deepEqual(original.pose(n.id),baseline.pose(n.id));
    equal(original.pose('hit').position[0],1);
    equal(original.step().sensorEvents,undefined); // stopped on the far side.
    equal(original.journal().flatMap(r=>r.sensorEvents??[]).filter(e=>e.kind==='transit').length,1);
  }finally{original.dispose();baseline.dispose();replay?.dispose();}
});

test('unsupported transit options are rejected and fast dynamic spheres stay sampled',async()=>{
  for(const change of [
    b=>{b.transit=true;}, b=>{b.shape={kind:'box',halfExtents:[.2,.2,.2]};}, b=>{delete b.sensor;},
  ]){
    const doc=transitFixture();change(doc.simulation.bodies[0]);
    await rejects(createWorld(doc),/Sensor transit requires/);
  }
  const doc=transitFixture();
  const target=doc.simulation.bodies.find(b=>b.id==='hit');
  target.mode='dynamic';target.velocity=[100,0,0];
  doc.simulation.paths=doc.simulation.paths.filter(p=>p.id!=='hit');
  doc.scene.nodes.find(n=>n.id==='hit').position=[-.7,2,.49];
  const world=await createWorld(doc);
  try{
    equal(world.step().sensorEvents,undefined);
    ok(world.pose('hit').position[0]>.9);
  }finally{world.dispose();}
});

test('a body that crosses a sensor and leaves the world in one tick reports no transit, nor breaks the next restore',async()=>{
  const doc=transitFixture();
  doc.scene.nodes=doc.scene.nodes.slice(0,2);
  // The sensor stands under the world, where nothing that moves may stay; it does not fall, and does.
  doc.scene.nodes[0].position=[0,-5,0];
  doc.scene.nodes[1].position=[-2,-3.9,0];
  doc.simulation.bodies=doc.simulation.bodies.slice(0,2);
  doc.simulation.bodies[0].shape.radius=1.1;
  doc.simulation.paths=[{id:'hit',keys:[{tick:0,position:[-2,-3.9,0]},{tick:1,position:[2,-4.1,0]}]}];
  const world=await createWorld(doc);
  let replay;
  try{
    const first=world.step();
    equal(first.sensorEvents,undefined);
    deepEqual(first.despawned.map(({id,reason})=>[id,reason]),[['hit','below-world']]);
    deepEqual(world.pose('zone').position,[0,-5,0]);
    replay=await createWorld(doc,{snapshot:world.checkpoint()});
    deepEqual(replay.step(),world.step());
  }finally{world.dispose();replay?.dispose();}
});

test('nobody asks about what is out of reach of a zone, and all that touches one is told, however it is turned',async()=>{
  // Four solids that reach further one way than another, the far end of each a centimetre into a ball of half a metre, or a centimetre short of it.
  const s=Math.SQRT1_2, corner=(()=>{const a=[-1/Math.sqrt(3),-1/Math.sqrt(3),-1/Math.sqrt(3)],half=Math.hypot(1-a[0],a[1],a[2]),q=[0,-a[2],a[1],1-a[0]];return q.map(v=>v/half);})();
  const shapes=[
    // From the middle of a cube to a corner of it, turned towards the zone.
    ['cube',{kind:'box',halfExtents:[1,1,1]},Math.sqrt(3),corner],
    ['capsule',{kind:'capsule',radius:.2,halfHeight:1},1.2,[0,0,s,s]],
    ['cylinder',{kind:'cylinder',radius:.1,halfHeight:1.5},Math.hypot(.1,1.5),[0,0,Math.sin((Math.PI/2+Math.atan2(.1,1.5))/2),Math.cos((Math.PI/2+Math.atan2(.1,1.5))/2)]],
    ['far-part',{kind:'compound',parts:[{shape:{kind:'box',halfExtents:[.2,.2,.2]}},{shape:{kind:'sphere',radius:.1},position:[-2.4,0,0]}]},2.5,[0,0,0,1]],
  ];
  const nodes=[],bodies=[],touching=[];
  for(const [k,[name,shape,reach,rotation]] of shapes.entries())for(const [at,gap] of [['in',-.01],['out',.01]]){
    const zone=`zone-${name}-${at}`,id=`${name}-${at}`,y=20*k+3,z=at==='in'?0:20;
    nodes.push({id:zone,position:[0,y,z],primitive:{kind:'sphere',radius:.5}},{id,position:[.5+reach+gap,y,z],quaternion:rotation,primitive:{kind:'box',width:.1,height:.1,depth:.1}});
    bodies.push({id:zone,mode:'fixed',sensor:true,shape:{kind:'sphere',radius:.5}},{id,mode:'dynamic',shape});
    if(at==='in')touching.push(id);
  }
  const {default:backend}=await import('@dimforge/rapier3d-compat'),own=backend.Collider.prototype.intersectsShape;let asked=0;
  const world=await createWorld({format:'this.world/1',scene:{version:'2',nodes},simulation:{gravity:[0,0,0],bodies}});
  backend.Collider.prototype.intersectsShape=function(...args){asked++;return own.apply(this,args);};
  try{
    deepEqual(world.step().sensorEvents.map(({sensor,body,kind})=>[body,sensor===`zone-${body}`,kind]).sort(),touching.map(id=>[id,true,'enter']).sort());
    // Eight zones, eight bodies: each is asked about its own zone, once for each of its parts, and about no other.
    ok(asked<=10,asked+' questions for '+nodes.length+' things');
  }finally{backend.Collider.prototype.intersectsShape=own;world.dispose();}
});
