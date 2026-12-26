import test from 'node:test';
import {deepEqual,equal,match,ok,rejects,throws} from 'node:assert/strict';
import {PhysicsWorld,advanceFrame} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';
import {createSpatialWaterExchange1D} from '@this-rs/3d/spatial-water-exchange';
import {createReciprocalDrag1D} from '@this-rs/3d/reciprocal-drag';

const producerFormat=/^this-3d\.web-checkpoint-producer\/1:sha256:[a-f0-9]{64}$/;
function noOpaqueReads(header,counter){
  return {...header,get bytes(){counter.reads++;throw new Error('incompatible bytes were read');}};
}

test('direct authored checkpoint binds before an incompatible opaque read, including the JS constructor',async t=>{
  const original=await PhysicsWorld.create();
  t.after(()=>original.dispose());
  original.attachActorAtFeet('pilot',0,0,0,.35);
  for(const place of [[0,0,0],[0,0,0,0],[0,NaN,0,.35],[0,0,0,.35,-1]])throws(()=>original.attachActorAtFeet('other',...place),/Invalid actor place or size/);
  advanceFrame(original,[{id:'pilot',dx:.03,dy:-.003,dz:0}]);
  const saved=original.checkpoint();
  equal(saved.format,'metagochi.physics/2');
  match(saved.producer,producerFormat);
  ok(saved.bytes instanceof Uint8Array);
  for(const [header,pattern] of [
    [{format:'metagochi.physics/1'},/checkpoint format/],
    [{format:saved.format},/producer/],
    [{format:saved.format,producer:saved.producer+'-different'},/producer/],
  ]){
    const accesses={reads:0};
    const incompatible=noOpaqueReads(header,accesses);
    throws(()=>PhysicsWorld.assertCheckpointProducer(incompatible),pattern);
    throws(()=>new PhysicsWorld({},incompatible),pattern);
    await rejects(PhysicsWorld.restore(incompatible),pattern);
    equal(accesses.reads,0);
  }
  await rejects(PhysicsWorld.restore({...saved,bytes:Array.from(saved.bytes)}),/Uint8Array/);
  const resumed=await PhysicsWorld.restore(structuredClone(saved));
  t.after(()=>resumed.dispose());
  deepEqual(resumed.checkpoint(),saved);
  for(let i=0;i<6;i++)deepEqual(advanceFrame(resumed),advanceFrame(original));
  deepEqual(resumed.checkpoint(),original.checkpoint());
});

const source={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'wall',position:[-.17,4,0],primitive:{kind:'box'}},
    {id:'ball',position:[-1.6,4.52,0],primitive:{kind:'sphere'}},
  ]},
  simulation:{gravity:[0,0,0],bodies:[
    {id:'wall',mode:'fixed',shape:{kind:'compound',parts:[
      {position:[.17,0,0],rotation:[0,0,1.00009*Math.SQRT1_2,1.00009*Math.SQRT1_2],shape:{kind:'box',halfExtents:[.8,.12,.35]}},
      {position:[0,0,2],shape:{kind:'sphere',radius:.1}},
    ]}},
    {id:'ball',mode:'dynamic',velocity:[6,0,0],shape:{kind:'sphere',radius:.1}},
  ]},
};
const probe={mode:'fixed',center:[-1,4.52,0],radius:.1,direction:[1,0,0],maxDistance:2};

test('World rejects old and mismatched producers even for same-source checkpoints; exact replay still works',async t=>{
  const world=await createWorld(source);
  t.after(()=>world.dispose());
  for(let i=0;i<5;i++)world.step();
  const saved=world.checkpoint(), before=world.sweepSphere(probe);
  equal(saved.format,'this.world.snapshot/2');
  equal(before.id,'wall');
  ok(Math.abs(before.distance-.78)<1e-5,'normalized offset box geometry');
  const accesses={reads:0};
  const garbage=noOpaqueReads({format:saved.physics.format,producer:'incompatible'},accesses);
  await rejects(createWorld(source,{snapshot:{...saved,format:'this.world.snapshot/1',physics:garbage}}),/World checkpoint format/);
  await rejects(createWorld(source,{snapshot:{...saved,physics:garbage}}),/physics checkpoint producer/i);
  equal(accesses.reads,0);
  deepEqual(world.sweepSphere(probe),before);
  deepEqual(world.checkpoint(),saved);
  const resumed=await createWorld(source,{snapshot:structuredClone(saved)});
  t.after(()=>resumed.dispose());
  for(let i=5;i<40;i++){
    deepEqual(resumed.step(),world.step());
    deepEqual(resumed.pose('ball'),world.pose('ball'));
    deepEqual(resumed.sweepSphere(probe),world.sweepSphere(probe));
  }
  deepEqual(resumed.checkpoint(),world.checkpoint());
});

test('both coupled envelopes reject a foreign inner producer before bytes, then keep exact current continuation',async t=>{
  const scenarios=[
    [createSpatialWaterExchange1D,{cellWidth:.2,bodyMass:2,initialBodyVelocity:2,density:1000,depth:Array(21).fill(1)},
      (model,tick)=>model.step(tick,tick%2===0?.125:undefined),'this-3d.spatial-water-exchange'],
    [createReciprocalDrag1D,{bodyMass:1,fluidMass:3,dragCoefficient:2,initialBodyVelocity:2},
      (model,tick)=>model.step(tick),'this-3d.reciprocal-drag'],
  ];
  for(const [create,options,step,baseFormat] of scenarios){
    const model=await create(options);
    t.after(()=>model.dispose());
    for(let i=0;i<9;i++)await step(model,i);
    const saved=model.checkpoint(), accesses={reads:0};
    equal(saved.format,baseFormat+'/2');
    const wrongPhysics=noOpaqueReads({...saved.world.physics,producer:'wrong'},accesses);
    const mixed={...saved,world:{...saved.world,physics:wrongPhysics}};
    const incompatibleFluid={...mixed,get water(){throw new Error('fluid inputs read before producer check');}};
    await rejects(create({...options,snapshot:{...saved,format:baseFormat+'/1'}}),/checkpoint/);
    await rejects(create({...options,snapshot:mixed}),/producer/);
    await rejects(create({...options,snapshot:incompatibleFluid}),/producer/);
    equal(accesses.reads,0);
    deepEqual(model.checkpoint(),saved);

    const resumed=await create({...options,snapshot:structuredClone(saved)});
    t.after(()=>resumed.dispose());
    for(let i=9;i<18;i++)deepEqual(await step(resumed,i),await step(model,i));
    deepEqual(resumed.checkpoint(),model.checkpoint());
  }
});
