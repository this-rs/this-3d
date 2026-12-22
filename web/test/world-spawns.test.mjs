import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

const p=[0,1.25,0], p2=[0,1.25,3], r=.3;
const doc={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'a',position:p,primitive:{kind:'sphere',radius:r}},
    {id:'b',position:p2,primitive:{kind:'sphere',radius:r}},
    {id:'sensor',position:p,primitive:{kind:'sphere',radius:1}},
    {id:'static',position:[5,1.25,3],primitive:{kind:'sphere',radius:r}},
    {id:'active',position:[5,3,5],primitive:{kind:'sphere',radius:r}},
    {id:'actor',position:[-1,0,0],primitive:{kind:'sphere',radius:r}},
  ]},
  simulation:{actors:[{id:'actor',speed:12}],bodies:[
    {id:'a',mode:'dynamic',activation:'host',shape:{kind:'sphere',radius:r}},
    {id:'b',mode:'dynamic',activation:'host',shape:{kind:'sphere',radius:r}},
    {id:'sensor',mode:'fixed',shape:{kind:'sphere',radius:1},sensor:true},
    {id:'static',mode:'fixed',shape:{kind:'sphere',radius:r}},
    {id:'active',mode:'dynamic',shape:{kind:'sphere',radius:r}},
  ]},
};
async function make(t,source=doc,options){
  const world=await createWorld(source,options);
  t.after(()=>world.dispose());
  return world;
}
const command=(body,atTick)=>({body,atTick});
const ray={origin:[0,1.25,-2],direction:[0,0,1],maxDistance:4};
const overlap={center:p,radius:.1};
const apply=(world,receipt)=>world.step(receipt.commands,{wrenches:receipt.wrenches,despawns:receipt.despawns,spawns:receipt.spawns});

test('one committed birth publishes queries, sensor entry and existing-motion parity before advancing',async t=>{
  const world=await make(t),control=await make(t);
  const old=world.checkpoint();
  const reservedRestore=await make(t,doc,{snapshot:old});
  for(const w of [world,control,reservedRestore]){
    equal(w.pose('a'),undefined);equal(w.rigidBodyKinematics('a'),undefined);
    equal(w.raycast(ray),undefined);deepEqual(w.overlapSphere(overlap).hits,[]);
    ok(!w.actor('actor').observe().visible.some(b=>b.id==='a'));
  }
  const input=[command('b',0),command('a',0)];
  const r1=world.step([],{spawns:input});
  deepEqual(r1.spawns,[command('a',0),command('b',0)]);
  deepEqual(r1.spawned,[{id:'a',tick:1,position:p},{id:'b',tick:1,position:p2}]);
  deepEqual(r1.sensorEvents,[{sensor:'sensor',body:'a',kind:'enter'}]);
  const noBirth=control.step();
  deepEqual(r1.events,noBirth.events);deepEqual(world.pose('active'),control.pose('active'));
  equal(world.pose('a').position[1],1.25);equal(world.raycast(ray).id,'a');
  deepEqual(world.overlapSphere(overlap).hits,[{id:'a',mode:'dynamic',parts:[0]}]);
  equal(world.sweepSphere({center:ray.origin,direction:ray.direction,maxDistance:ray.maxDistance,radius:.1}).id,'a');
  ok(world.actor('actor').observe().visible.some(b=>b.id==='a'));
  ok(world.rigidBodyKinematics('a').mass>0);
  deepEqual(apply(reservedRestore,r1),r1);
  deepEqual(reservedRestore.checkpoint(),world.checkpoint());
  const restored=await make(t,doc,{snapshot:world.checkpoint()});
  equal(restored.raycast(ray).id,'a');
  let result;
  for(let i=0;i<6;i++){
    const actor=world.actor('actor').intent([1,0],world.tick);
    result=world.step([actor]);
    deepEqual(apply(restored,result),result);
    equal(result.spawned,undefined);
    equal(result.sensorEvents,undefined);
  }
  ok(result.events[0].blocked,'new sphere must participate in actor movement on following ticks');
  ok(world.pose('a').position[1]<1.25,'not simulated until the tick after birth');
  deepEqual(restored.checkpoint(),world.checkpoint());
  r1.spawned[0].position[0]=10;r1.spawns[0].atTick=10;input[0].body='unknown';
  deepEqual(world.journal()[0].spawned[0],{id:'a',tick:1,position:p});
});

test('invalid input rejects the whole mixed batch; no reuse after host removal or restore',async t=>{
  const world=await make(t), old=world.checkpoint();
  const moving=world.actor('actor').intent([1,0],0);
  const force={body:'active',atTick:0,force:[2,0,0]};
  for(const bad of [command('a',0),command('a',1),command('static',0),command('active',0),
    command('actor',0),command('unknown',0),{...command('b',0),radius:.1}]){
    throws(()=>world.step([moving],{wrenches:[force],spawns:[command('a',0),bad]}),/host spawn/);
  }
  throws(()=>world.step([moving],{spawns:Array(33).fill(command('a',0))}),/host spawns/);
  throws(()=>world.step([moving],{spawns:[command('a',0)],despawns:[command('a',0)]}),/host despawn/);
  throws(()=>world.step([moving],{spawns:[command('a',0)],wrenches:[{...force,body:'a'}]}),/body wrench/);
  equal(world.tick,0);deepEqual(world.checkpoint(),old);deepEqual(world.journal(),[]);
  const receipt=world.step([moving],{spawns:[command('a',0)],wrenches:[force]});
  equal(receipt.spawned[0].id,'a');equal(receipt.wrenches[0].body,'active');
  const gone=world.step([],{despawns:[command('a',1)]});
  deepEqual(gone.sensorEvents,[{sensor:'sensor',body:'a',kind:'exit'}]);
  const saved=world.checkpoint(), restore=await make(t,doc,{snapshot:saved});
  for(const w of [world,restore]){
    equal(w.pose('a'),undefined);equal(w.removal('a').tick,2);
    throws(()=>w.step([],{spawns:[command('a',2)]}),/host spawn/);
    deepEqual(w.checkpoint(),saved);
  }
  deepEqual(apply(restore,world.step([],{spawns:[command('b',2)]})).spawned,[{id:'b',tick:3,position:p2}]);
  deepEqual(restore.checkpoint(),world.checkpoint());
});

test('source rejects shape, scale, dynamics and joint admissions outside the reserved contract',async()=>{
  for(const mutate of [
    d=>d.scene.nodes[0].primitive.radius=.4,
    d=>d.scene.nodes[0].scale=2,
    d=>d.simulation.bodies[0].mode='fixed',
    d=>d.simulation.bodies[0].velocity=[1,0,0],
    d=>d.simulation.bodies[0].shape={kind:'box',halfExtents:[.3,.3,.3]},
  ]){
    const altered=structuredClone(doc);mutate(altered);
    await rejects(createWorld(altered),/reserved dynamic sphere/);
  }
  const attached=structuredClone(doc);
  attached.simulation.joints=[{a:'static',b:'a',anchorA:[0,0,0],anchorB:[0,0,0]}];
  // A joint that is born must find its two ends together (entity-assemblies.test.mjs has the rest).
  await rejects(createWorld(attached),/anchors must initially meet/);
});

test('checkpoint rejects inconsistent birth metadata for absent, live and tombstoned bodies',async t=>{
  const world=await make(t),before=world.checkpoint();
  const noBody=structuredClone(before);noBody.spawned=[{id:'a',tick:1}];
  await rejects(createWorld(doc,{snapshot:noBody}),/snapshot birth/);
  world.step([],{spawns:[command('a',0)]});
  const after=world.checkpoint();
  for(const edit of [s=>delete s.spawned,s=>s.spawned[0].id='b',s=>s.spawned[0].tick=2,
    s=>s.spawned.push({id:'a',tick:1}),s=>s.spawned[0].arbitrary=true]){
    const invalid=structuredClone(after);edit(invalid);
    await rejects(createWorld(doc,{snapshot:invalid}),/snapshot birth|Snapshot body set/);
  }
  world.step([],{despawns:[command('a',1)]});
  const removed=world.checkpoint();
  removed.spawned[0].tick=2;
  await rejects(createWorld(doc,{snapshot:removed}),/snapshot tombstone/);
});
