import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

// One definition, instantiated by name scope: a reserved dynamic body with
// its own primitive, a render-only child and a fixed sensor zone.
const crate={primitive:{kind:'box',width:.8,height:.4,depth:.2},shape:{kind:'box',halfExtents:[.4,.2,.1]}};
const pill={primitive:{kind:'capsule',radius:.15,halfHeight:.25},shape:{kind:'capsule',radius:.15,halfHeight:.25}};
const instance=(name,definition,position,zone=position)=>({
  nodes:[
    {id:name+'.body',position,primitive:definition.primitive},
    {id:name+'.label',parent:name+'.body',position:[0,.3,0],primitive:{kind:'sphere',radius:.05}},
    {id:name+'.zone',position:zone,primitive:{kind:'sphere',radius:1}},
  ],
  bodies:[
    {id:name+'.body',mode:'dynamic',activation:'host',shape:definition.shape},
    {id:name+'.zone',mode:'fixed',sensor:true,shape:{kind:'sphere',radius:1}},
  ],
});
const compose=(instances,extra={nodes:[],bodies:[]})=>({format:'this.world/1',scene:{version:'2',
  nodes:[...instances.flatMap(i=>i.nodes),...extra.nodes]},
  simulation:{bodies:[...instances.flatMap(i=>i.bodies),...extra.bodies]}});
const quarterY=[0,Math.SQRT1_2,0,Math.SQRT1_2];
const eastPose={position:[6,2.5,-3],rotation:quarterY};
const doc=compose([instance('west',crate,[-4,2.5,0]),instance('east',crate,[40,9,40],eastPose.position),instance('pill',pill,[0,3,6])],
  {nodes:[{id:'anchor',position:[0,2.5,12],primitive:{kind:'sphere',radius:.2}}],
   bodies:[{id:'anchor',mode:'dynamic',shape:{kind:'sphere',radius:.2}}]});
const make=async(t,source=doc,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const apply=(world,receipt)=>world.step(receipt.commands,{wrenches:receipt.wrenches,despawns:receipt.despawns,spawns:receipt.spawns});
const near=(a,b,tolerance=1e-6)=>Math.abs(a-b)<=tolerance;
const rayZ=(world,[x,y,z])=>world.raycast({origin:[x,y,z-3],direction:[0,0,1],maxDistance:6});
const births=[{body:'west.body',atTick:0},{body:'pill.body',atTick:0,rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2]},{body:'east.body',atTick:0,position:[...eastPose.position],rotation:[...eastPose.rotation]}];

test('two copies of one composition are born at host poses in a single tick, then diverge',async t=>{
  const world=await make(t), control=await make(t);
  for(const id of ['west.body','east.body','pill.body']){
    equal(world.pose(id),undefined);equal(world.rigidBodyReference(id),undefined);
  }
  deepEqual(world.overlapBox({center:[0,3,0],halfExtents:[60,20,60]}).hits,[{id:'anchor',mode:'dynamic',parts:[0]}]);
  const r1=world.step([],{spawns:births});
  deepEqual(r1.spawns.map(row=>row.body),['east.body','pill.body','west.body'],'canonical lexical order');
  deepEqual(r1.spawns[0],{body:'east.body',atTick:0,...eastPose});
  deepEqual(r1.spawned,[{id:'east.body',tick:1,position:[6,2.5,-3]},{id:'pill.body',tick:1,position:[0,3,6]},{id:'west.body',tick:1,position:[-4,2.5,0]}]);
  deepEqual(r1.sensorEvents,[{sensor:'east.zone',body:'east.body',kind:'enter'},{sensor:'pill.zone',body:'pill.body',kind:'enter'},
    {sensor:'west.zone',body:'west.body',kind:'enter'}],'each copy enters its own zone on the birth tick');
  // Existing motion is unaffected by a birth: same events and anchor pose.
  const quiet=control.step();
  deepEqual(r1.events,quiet.events);deepEqual(world.pose('anchor'),control.pose('anchor'));
  // The override pose is the committed pose, not the authored node pose.
  const east=world.pose('east.body'), west=world.pose('west.body');
  deepEqual(east.position,[6,2.5,-3]);
  ok(east.rotation.every((v,i)=>near(v,quarterY[i],1e-7)));
  deepEqual(west.rotation,[0,0,0,1]);
  equal(world.pose('east.label'),undefined,'render-only child is not an implicit body');
  deepEqual(world.overlapSphere({center:[40,9,40],radius:2}).hits,[],'nothing is left at the authored east position');
  // Same geometry, different orientation: along Z the unrotated crate is
  // .1 m thick and the quarter-turned copy .4 m.
  ok(near(rayZ(world,west.position).distance,3-.1,1e-5));
  ok(near(rayZ(world,east.position).distance,3-.4,1e-5));
  equal(world.overlapBox({center:[6,2.5,-3.35],halfExtents:[.02,.02,.02]}).hits[0]?.id,'east.body');
  deepEqual(world.overlapBox({center:[6.35,2.5,-3],halfExtents:[.02,.02,.02]}).hits,[],'the long axis no longer lies along X');
  // The capsule was born lying along X.
  equal(world.overlapSphere({center:[.35,3,6],radius:.02}).hits[0]?.id,'pill.body');
  deepEqual(world.overlapSphere({center:[0,3.35,6],radius:.02}).hits,[]);
  deepEqual(world.rigidBodyReference('east.body'),{body:'east.body',generation:1});
  ok(world.rigidBodyKinematics('west.body').mass>0);

  // Edit one copy only, then retire the other.
  const push={body:'west.body',atTick:1,force:[40,0,0],generation:1};
  const r2=world.step([],{wrenches:[push]});
  equal(r2.wrenches[0].body,'west.body');
  const r3=world.step([],{despawns:[{body:'east.body',atTick:2,generation:1}]});
  deepEqual(r3.despawned.map(row=>[row.id,row.reason]),[['east.body','host-request']]);
  deepEqual(r3.sensorEvents,[{sensor:'east.zone',body:'east.body',kind:'exit'}]);
  equal(world.pose('east.body'),undefined);
  equal(world.rigidBodyReference('east.body'),undefined);
  ok(world.pose('west.body').position[0]>-4,'the pushed copy moved');
  ok(near(world.pose('pill.body').position[0],0,1e-6),'the untouched copy did not move sideways');
  equal(world.overlapBox({center:eastPose.position,halfExtents:[1,3,1]}).hits.length,0);
  equal(world.overlapBox({center:world.pose('west.body').position,halfExtents:[.05,.05,.05]}).hits[0].id,'west.body');
  throws(()=>world.step([],{spawns:[{body:'east.body',atTick:3}]}),/host spawn/,'an identity is not reused after removal');

  // Cold replay from the document and warm replay from the birth checkpoint.
  const cold=await make(t);
  let warm;
  for(const [index,row] of world.journal().entries()){
    deepEqual(apply(cold,row),row,'cold replay tick '+row.tick);
    if(index===0)warm=await make(t,doc,{snapshot:cold.checkpoint()});
    else deepEqual(apply(warm,row),row,'warm replay tick '+row.tick);
  }
  deepEqual(cold.checkpoint(),world.checkpoint());
  deepEqual(warm.checkpoint(),world.checkpoint());
  for(let i=0;i<20;i++)deepEqual(apply(cold,world.step()),world.journal().at(-1));
  deepEqual(cold.checkpoint(),world.checkpoint());
  // Receipts are detached from caller and journal mutations.
  births[2].position[0]=99;r1.spawns[0].position[1]=99;
  deepEqual(world.journal()[0].spawns[0],{body:'east.body',atTick:0,position:[6,2.5,-3],rotation:quarterY});
});

test('a rejected batch leaves pose, events, journal and checkpoint untouched, whatever its position in the batch',async t=>{
  const world=await make(t);
  world.step([],{spawns:[{body:'west.body',atTick:0}]});
  const snapshot=world.checkpoint(), journal=world.journal(), pose=world.pose('west.body');
  const valid=[{body:'east.body',atTick:1,...eastPose},{body:'pill.body',atTick:1}];
  const force={body:'west.body',atTick:1,force:[5,0,0]};
  const invalidSpawns=[
    {body:'east.body',atTick:1,position:[0,1001,0]},{body:'east.body',atTick:1,position:[0,NaN,0]},{body:'east.body',atTick:1,position:[0,1]},
    {body:'east.body',atTick:1,rotation:[0,0,0,.9]},{body:'east.body',atTick:1,rotation:[0,0,0,0]},{body:'east.body',atTick:1,rotation:[0,0,1]},
    {body:'east.body',atTick:1,rotation:[0,0,Infinity,1]},{body:'east.body',atTick:1,scale:2},{body:'east.body',atTick:0},{body:'east.body',atTick:2},
    {body:'west.body',atTick:1},{body:'west.label',atTick:1},{body:'west.zone',atTick:1},{body:'anchor',atTick:1},{body:'missing',atTick:1},
  ];
  for(const bad of invalidSpawns){
    // The invalid operation is last, after valid births and a valid wrench.
    throws(()=>world.step([],{wrenches:[force],spawns:[valid[1],bad]}),/host spawn/,JSON.stringify(bad));
    throws(()=>world.step([],{wrenches:[force],spawns:[bad,valid[1]]}),/host spawn/);
  }
  throws(()=>world.step([],{spawns:[valid[0],valid[0]]}),/host spawn/,'duplicate in one batch');
  throws(()=>world.step([],{spawns:Array.from({length:33},()=>valid[0])}),/host spawns/,'batch budget');
  // Stale generation: the live copy was born at tick 1, not authored (0).
  throws(()=>world.step([],{spawns:valid,despawns:[{body:'west.body',atTick:1,generation:0}]}),/stale body generation/);
  throws(()=>world.step([],{spawns:valid,wrenches:[{...force,generation:0}]}),/stale body generation/);
  throws(()=>world.step([],{spawns:valid,despawns:[{body:'east.body',atTick:1}]}),/host despawn/,'no despawn of a body born in the same batch');
  throws(()=>world.step([],{spawns:valid,wrenches:[{...force,body:'east.body'}]}),/body wrench/);
  equal(world.tick,1);
  deepEqual(world.checkpoint(),snapshot);deepEqual(world.journal(),journal);deepEqual(world.pose('west.body'),pose);
  // The same valid operations are then accepted together.
  const accepted=world.step([],{wrenches:[force],spawns:valid,despawns:[]});
  deepEqual(accepted.spawned.map(row=>row.id),['east.body','pill.body']);
  equal(accepted.wrenches[0].body,'west.body');
});

test('the source admits only an unscaled root primitive that is exactly its collider',async()=>{
  const fresh=()=>structuredClone(doc);
  const body=(d,name)=>d.simulation.bodies.find(row=>row.id===name+'.body');
  const node=(d,name)=>d.scene.nodes.find(row=>row.id===name+'.body');
  for(const mutate of [
    d=>node(d,'west').primitive.width=.81,
    d=>body(d,'west').shape.halfExtents[1]=.21,
    d=>delete node(d,'west').primitive.depth,
    d=>node(d,'west').scale=2,
    d=>node(d,'west').primitive={kind:'sphere',radius:.2},
    d=>body(d,'west').shape={kind:'compound',parts:[{shape:{kind:'box',halfExtents:[.4,.2,.1]}}]},
    d=>body(d,'west').mode='fixed',
    d=>body(d,'west').mode='kinematic',
    d=>body(d,'west').friction=.2,
    d=>body(d,'west').velocity=[1,0,0],
    d=>body(d,'west').activation='agent',
    d=>node(d,'pill').primitive.halfHeight=.3,
    d=>body(d,'pill').shape.radius=.2,
    d=>delete node(d,'pill').primitive.radius,
    d=>body(d,'pill').shape={kind:'cylinder',radius:.15,halfHeight:.25},
  ]){
    const altered=fresh();mutate(altered);
    await rejects(createWorld(altered),/reserved dynamic sphere, box or capsule/);
  }
  // Hierarchy: a reserved body cannot hang under a parent, and the scene
  // refuses a parent cycle before any world exists.
  const child=fresh();child.scene.nodes.find(row=>row.id==='west.body').parent='anchor';
  await rejects(createWorld(child),/Invalid body/);
  const cycle=fresh();
  cycle.scene.nodes.find(row=>row.id==='west.label').parent='east.label';
  cycle.scene.nodes.find(row=>row.id==='east.label').parent='west.label';
  await rejects(createWorld(cycle));
  const jointed=fresh();
  jointed.simulation.joints=[{a:'anchor',b:'west.body',anchorA:[0,0,0],anchorB:[0,0,0]}];
  await rejects(createWorld(jointed),/Invalid joint/);
});

test('checkpoints taken after posed births restore the pose and refuse forged birth metadata',async t=>{
  const world=await make(t);
  world.step([],{spawns:[{body:'east.body',atTick:0,...eastPose}]});
  const saved=world.checkpoint();
  deepEqual(saved.spawned,[{id:'east.body',tick:1}],'the pose lives in the physics state, not in birth metadata');
  const restored=await make(t,doc,{snapshot:saved});
  deepEqual(restored.pose('east.body'),world.pose('east.body'));
  deepEqual(restored.rigidBodyReference('east.body'),{body:'east.body',generation:1});
  for(const edit of [s=>delete s.spawned,s=>s.spawned[0].id='west.body',s=>s.spawned[0].tick=2,s=>s.spawned[0].position=[0,0,0]]){
    const forged=structuredClone(saved);edit(forged);
    await rejects(createWorld(doc,{snapshot:forged}),/snapshot birth|Snapshot body set/);
  }
  for(let i=0;i<30;i++)deepEqual(apply(restored,world.step()),world.journal().at(-1));
  deepEqual(restored.checkpoint(),world.checkpoint());
});

test('224 reserved bodies are born 32 per tick at distinct poses and stay individually addressable',async t=>{
  const count=224;
  const name=i=>'n'+String(i).padStart(3,'0');
  const source=compose([],{
    nodes:Array.from({length:count},(_,i)=>({id:name(i),position:[0,500,0],primitive:i%2?pill.primitive:crate.primitive})),
    bodies:Array.from({length:count},(_,i)=>({id:name(i),mode:'dynamic',activation:'host',shape:i%2?pill.shape:crate.shape})),
  });
  source.simulation.gravity=[0,0,0];
  const world=await make(t,source), cold=await make(t,source);
  const place=i=>[(i%16)*2-15,3+Math.floor(i/16)*2,0];
  for(let tick=0;tick<7;tick++){
    const spawns=Array.from({length:32},(_,k)=>({body:name(tick*32+k),atTick:tick,position:place(tick*32+k)}));
    const receipt=world.step([],{spawns});
    equal(receipt.spawned.length,32);
    deepEqual(apply(cold,receipt),receipt);
  }
  throws(()=>world.step([],{spawns:[{body:name(0),atTick:7}]}),/host spawn/);
  for(let i=0;i<count;i++){
    deepEqual(world.pose(name(i)).position,place(i));
    deepEqual(world.overlapSphere({center:place(i),radius:.05}).hits,[{id:name(i),mode:'dynamic',parts:[0]}]);
    equal(world.rigidBodyReference(name(i)).generation,Math.floor(i/32)+1);
  }
  deepEqual(world.overlapBox({center:[0,500,0],halfExtents:[5,5,5]}).hits,[]);
  deepEqual(cold.checkpoint(),world.checkpoint());
});
