import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const rails={
  kind:'compound',
  parts:[
    {shape:box(.25,1.2,.35),position:[0,1,-1.3]},
    {shape:box(.25,.35,1.2),position:[0,1,1.3],rotation:[Math.SQRT1_2,0,0,Math.SQRT1_2]},
  ],
};
const scene={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'gate',primitive:{kind:'box',width:.5,height:7,depth:9},position:[0,0,0]},
    {id:'walker',primitive:{kind:'sphere'},position:[-2,0,0]},
  ]},
  simulation:{
    actors:[{id:'walker',speed:2}],
    bodies:[{id:'gate',mode:'fixed',shape:rails}],
  },
};
const forward=world=>world.actor('walker').intent([1,0],world.tick);
function go(world,steps){
  const output=[];
  for(let i=0;i<steps;i++)output.push(world.step([forward(world)]));
  return output;
}
const moved=v=>v.pose('walker').position[0];

test('the same headless proxy leaves a passage, blocks its rotated rail, and survives restore',async t=>{
  const passage=await createWorld(scene);
  t.after(()=>passage.dispose());
  go(passage,110);
  ok(moved(passage)>1,'actor should pass through the gap despite the solid visual box');

  const against=structuredClone(scene);
  against.scene.nodes[1].position[2]=1.3;
  const wall=await createWorld(against);
  t.after(()=>wall.dispose());
  go(wall,30);
  const resumed=await createWorld(against,{snapshot:wall.checkpoint()});
  t.after(()=>resumed.dispose());
  const trace=go(wall,80);
  deepEqual(go(resumed,80),trace);
  ok(trace.some(receipt=>receipt.events[0].blocked),'collision must be reported at the rail');
  ok(moved(wall)<-.5,'actor must remain before the collider');
  deepEqual(resumed.pose('gate'),wall.pose('gate'));

  const noVisualHull=structuredClone(against);
  noVisualHull.scene.nodes[0].primitive={kind:'sphere',radius:.1};
  const renamedDisplay=await createWorld(noVisualHull);
  t.after(()=>renamedDisplay.dispose());
  go(renamedDisplay,30);
  deepEqual(go(renamedDisplay,80),trace,'visual LOD must not change receipts or physics');
});

test('one dynamic body owns box, sphere and capsule parts and their local offsets',async t=>{
  const shape={kind:'compound',parts:[
    {shape:box(.5,.2,.3)},
    {shape:{kind:'sphere',radius:.2},position:[.9,0,0]},
    {shape:{kind:'capsule',radius:.1,halfHeight:.4},rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2]},
  ]};
  const world=await PhysicsWorld.create();
  t.after(()=>world.dispose());
  const body=world.addRigidBody('payload',{position:[0,4,0],shape});
  equal(body.numColliders(),3);
  deepEqual({...body.collider(1).translationWrtParent()},{x:Math.fround(.9),y:0,z:0});
  const localRotation={...body.collider(2).rotationWrtParent()};
  ok(Math.abs(localRotation.z-Math.SQRT1_2)<1e-6);
  world.step();
  const restored=await PhysicsWorld.restore(world.checkpoint());
  t.after(()=>restored.dispose());
  const state=restored.checkpoint();
  equal(state.props.length,1);
  equal(state.props[0].kind,'compound');
  const restoredBody=restored.world.getRigidBody(state.props[0].body);
  equal(restoredBody.numColliders(),3);
  deepEqual({...restoredBody.collider(2).rotationWrtParent()},localRotation);
  for(let i=0;i<20;i++){world.step();restored.step();}
  deepEqual(restored.getRigidPose('payload'),world.getRigidPose('payload'));
  ok(world.getRigidPose('payload').position[1]<3.9);
});

test('rejects invalid compound parts atomically before allocating a body',async t=>{
  const world=await PhysicsWorld.create();
  t.after(()=>world.dispose());
  const invalid=[
    [],
    Array.from({length:17},()=>({shape:box(1,1,1)})),
    [{shape:rails}],
    [{shape:box(1,1,1),rotation:[0,0,0,0]}],
    [{shape:box(1,1,1),position:[0,0,101]}],
    [{shape:{kind:'trimesh'}}],
  ];
  for(const parts of invalid) throws(()=>world.addRigidBody('b',{position:[0,0,0],shape:{kind:'compound',parts}}),TypeError);
  equal(world.checkpoint().props.length,0);
  equal(world.world.bodies.len(),1,'only the initial floor body exists');
  const malformed=structuredClone(scene);
  malformed.simulation.bodies[0].shape.parts[1].rotation=[0,0,0,0];
  await rejects(createWorld(malformed),/compound part transform/);
});

test('individually legal compounds still count against the aggregate world limit',async()=>{
  const overflowing={
    format:'this.world/1',
    scene:{version:'2',nodes:[]},
    simulation:{bodies:[]},
  };
  for(let i=0;i<65;i++){
    const id='b-'+String(i);
    overflowing.scene.nodes.push({id,primitive:{kind:'box'}});
    overflowing.simulation.bodies.push({id,mode:'fixed',shape:{kind:'compound',parts:Array.from({length:16},()=>({shape:box(.5,.5,.5)}))}});
  }
  await rejects(createWorld(overflowing),/collision proxy budget/);
});
