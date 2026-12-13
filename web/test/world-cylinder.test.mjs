import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {PhysicsWorld} from '@this-rs/3d';

const cylinder={kind:'cylinder',radius:.5,halfHeight:.75};
const source=shape=>({format:'this.world/1',scene:{version:'2',nodes:[
  {id:'payload',position:[0,5,0],primitive:{kind:'sphere',radius:.2}},
]},simulation:{gravity:[0,0,0],bodies:[{id:'payload',mode:'dynamic',density:2,shape}]}});

test('authored cylinder volume yields its analytic mass independent of visuals and replays after wrench',async t=>{
  const doc=source(cylinder),world=await createWorld(doc);
  t.after(()=>world.dispose());
  const mass=2*Math.PI*.5**2*1.5;
  ok(Math.abs(world.rigidBodyKinematics('payload').mass-mass)<1e-6);
  equal(world.overlapSphere({center:[.45,5,.45],radius:.1}).hits.length,0);
  const first=world.step([],{wrenches:[{body:'payload',atTick:0,force:[mass*60,0,0]}]});
  ok(Math.abs(world.rigidBodyKinematics('payload').linearVelocity[0]-1)<2e-6);
  const replay=await createWorld(doc),restored=await createWorld(doc,{snapshot:world.checkpoint()});
  t.after(()=>{replay.dispose();restored.dispose();});
  deepEqual(replay.step(first.commands,{wrenches:first.wrenches}),first);
  for(let i=0;i<4;i++){
    const receipt=world.step();
    deepEqual(restored.step(),receipt);deepEqual(replay.step(),receipt);
    deepEqual(restored.pose('payload'),world.pose('payload'));deepEqual(replay.pose('payload'),world.pose('payload'));
  }
  deepEqual(world.checkpoint(),restored.checkpoint());
});

test('wrong cylinder keys, bounds, and compound spelling reject before consuming a body id',async t=>{
  const invalid=[
    {...cylinder,radius:.0009},{...cylinder,halfHeight:100.1},{...cylinder,radius:Infinity},
    {kind:'cylinder',radius:.5,height:1.5},{...cylinder,halfExtents:[.5,.75,.5]},
  ];
  const world=await PhysicsWorld.create();
  t.after(()=>world.dispose());
  for(const shape of invalid){
    await rejects(createWorld(source(shape)),/shape/);
    await rejects(createWorld(source({kind:'compound',parts:[{shape}]})),/shape/);
    throws(()=>world.addRigidBody('fresh',{position:[0,5,0],shape}),/shape/);
  }
  world.addRigidBody('fresh',{position:[0,5,0],shape:cylinder});
  ok(world.getRigidPose('fresh'));
});
