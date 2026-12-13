import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

const ball=radius=>({kind:'sphere',radius});
const item=(id,mode,position,extra={})=>({id,mode,position,...extra});
const source=(items,extras={})=>({
  format:'this.world/1',
  scene:{version:'2',nodes:[
    ...items.map(({id,position})=>({id,position,primitive:ball(.25)})),
    ...(extras.actors??[]).map(({id})=>({id,position:[-10,0,0],primitive:ball(.25)})),
  ]},
  simulation:{gravity:[0,0,0],...extras,
    bodies:items.map(({position,...props})=>({shape:ball(.25),...props}))},
});
const fresh=async(t,doc,options)=>{const world=await createWorld(doc,options);t.after(()=>world.dispose());return world;};
const request=(body,atTick)=>({body,atTick});
const center=id=>id==='a'?[0,4,0]:[3,4,0];
const ray={origin:[0,4,-2],direction:[0,0,1],maxDistance:4};
const sweep={center:ray.origin,radius:.1,direction:ray.direction,maxDistance:ray.maxDistance};

test('commit removes an occupied compound from live queries, emits exit, and replays its final pose',async t=>{
  const doc=source([
    item('a','dynamic',center('a'),{velocity:[.1,0,0],shape:{kind:'compound',parts:[
      {shape:ball(.25),position:[0,0,0]},{shape:ball(.25),position:[0,0,1]},
    ]}}),
    item('b','dynamic',center('b')),
    item('zone','fixed',center('a'),{sensor:true,shape:ball(.75)}),
  ]);
  const world=await fresh(t,doc),control=await fresh(t,doc),baseline=await fresh(t,doc);
  const enter=world.step();control.step();baseline.step();
  deepEqual(enter.sensorEvents,[{sensor:'zone',body:'a',kind:'enter'}]);
  equal(world.raycast(ray).id,'a');equal(world.sweepSphere(sweep).id,'a');
  deepEqual(world.overlapSphere({center:center('a'),radius:.1}).hits.map(h=>h.id),['a']);
  const before=world.checkpoint();
  const fromBefore=await fresh(t,doc,{snapshot:before});
  const commands=[request('b',1),request('a',1)];
  const receipt=world.step([],{despawns:commands});
  const sorted=[request('a',1),request('b',1)];
  deepEqual(receipt.despawns,sorted);
  deepEqual(receipt.sensorEvents,[{sensor:'zone',body:'a',kind:'exit'}]);
  baseline.step();
  deepEqual(receipt.despawned,['a','b'].map(id=>({id,tick:2,reason:'host-request',position:baseline.pose(id).position})));
  for(const id of ['a','b']){
    equal(world.pose(id),undefined);
    equal(world.rigidBodyKinematics(id),undefined);
    deepEqual(world.removal(id),receipt.despawned.find(d=>d.id===id));
  }
  equal(world.raycast(ray),undefined);equal(world.sweepSphere(sweep),undefined);
  deepEqual(world.overlapSphere({center:center('a'),radius:3.3}).hits,[]);
  deepEqual(fromBefore.step(receipt.commands,{wrenches:receipt.wrenches,despawns:receipt.despawns}),receipt);
  deepEqual(control.step([], {despawns:sorted}),receipt);
  const after=world.checkpoint();
  deepEqual(fromBefore.checkpoint(),after);
  const restored=await fresh(t,doc,{snapshot:after});
  deepEqual(restored.removal('a'),world.removal('a'));
  equal(restored.sweepSphere(sweep),undefined);
  throws(()=>world.step([],{despawns:[request('a',2)]}),/host despawn/);
  deepEqual(world.checkpoint(),after);
  for(let i=0;i<5;i++){
    const step=world.step();deepEqual(restored.step(),step);
    deepEqual(step.despawned,[]);
    ok(!Object.hasOwn(step,'despawns'));
  }
  deepEqual(restored.checkpoint(),world.checkpoint());
  receipt.despawns[0].body='tampered';receipt.despawned[0].position[0]=42;
  commands[0].atTick=99;
  equal(world.journal()[1].despawns[0].body,'a');
  equal(world.removal('a').position[0],baseline.pose('a').position[0]);
});

test('host despawn rejects the whole mixed batch before it applies motion, wrenches or removal',async t=>{
  const items=[item('a','dynamic',center('a')),item('b','dynamic',center('b')),
    item('attached','dynamic',[7,4,0]),item('pin','fixed',[7,4,2]),item('lift','kinematic',[8,4,-3])];
  const doc=source(items,{actors:[{id:'pilot'}],joints:[{a:'pin',b:'attached',anchorA:[0,0,-1],anchorB:[0,0,1]}]});
  const model=await fresh(t,doc),control=await fresh(t,doc),before=model.checkpoint();
  const pilot=model.actor('pilot').intent([1,0],0);
  const wrench={body:'b',atTick:0,force:[2,0,0]},a=request('a',0);
  for(const bad of [request('a',0),request('a',1),request('pilot',0),request('pin',0),request('lift',0),
    request('attached',0),request('b',0),request('unknown',0),{...a,extra:true}]){
    throws(()=>model.step([pilot],{wrenches:[wrench],despawns:[a,bad]}),/host despawn/);
  }
  throws(()=>model.step([pilot],{despawns:Array(33).fill(a)}),/host despawns/);
  throws(()=>model.step([pilot],{despawns:null}),/host despawns/);
  throws(()=>model.step([{...pilot,observedAt:2}],{despawns:[a]}),/stale actor/);
  throws(()=>model.step([pilot],{wrenches:[{...wrench,atTick:2}],despawns:[a]}),/stale body wrench/);
  equal(model.tick,0);deepEqual(model.checkpoint(),before);deepEqual(model.journal(),[]);
  const receipt=model.step([pilot],{wrenches:[wrench],despawns:[a]});
  deepEqual(control.step([pilot],{wrenches:[wrench],despawns:[a]}),receipt);
  equal(model.pose('a'),undefined);ok(model.pose('b'));ok(model.pose('pilot'));
  const forged=structuredClone(model.checkpoint());
  // Frame rules also validate the tombstone vocabulary on restore.
  forged.despawned[0].reason='unknown';
  await rejects(createWorld(doc,{snapshot:forged}),/Invalid snapshot tombstone/);
});

test('natural removal already reached during the last interval keeps its reason',async t=>{
  const doc=source([item('a','dynamic',[0,-3.9,0],{velocity:[0,-30,0]})]);
  const world=await fresh(t,doc),baseline=await fresh(t,doc);
  const r=world.step([],{despawns:[request('a',0)]});
  deepEqual(r.despawned,baseline.step().despawned);
  equal(r.despawned[0].reason,'below-world');
  deepEqual(r.despawns,[request('a',0)]);
  equal(world.pose('a'),undefined);
});

test('after the final solid tick, the next actor step is no longer blocked by the removed collider',async t=>{
  const doc=source([item('blocker','dynamic',[-9.05,1,0],{density:10000,
    shape:{kind:'box',halfExtents:[.3,1,.6]}})],{gravity:[0,-9.81,0],actors:[{id:'pilot',speed:12}]});
  const world=await fresh(t,doc),control=await fresh(t,doc);
  const forward=w=>[w.actor('pilot').intent([1,0],w.tick)];
  for(let i=0;i<4;i++){deepEqual(world.step(forward(world)),control.step(forward(control)));}
  const last=world.step(forward(world),{despawns:[request('blocker',4)]});
  const lastControl=control.step(forward(control));
  deepEqual(last.events,lastControl.events);
  equal(last.events[0].blocked,true);
  const resumed=await fresh(t,doc,{snapshot:world.checkpoint()});
  const cleared=world.step(forward(world));
  deepEqual(resumed.step(forward(resumed)),cleared);
  equal(cleared.events[0].blocked,false);
  equal(control.step(forward(control)).events[0].blocked,true);
  ok(world.pose('pilot').position[0]-control.pose('pilot').position[0]>.15);
});
