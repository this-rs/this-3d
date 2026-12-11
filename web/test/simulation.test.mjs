import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {PhysicsWorld, advanceFrame} from '@this-rs/3d/physics';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createSceneSimulation} from '@this-rs/3d/simulation';
import {scene} from '../examples/scene-v2/fixture.js';

const specs=[{id:'crystal',shape:{kind:'sphere',radius:.47},restitution:.28}];
const read=view=>[...view.objects.get('crystal').position.toArray(),...view.objects.get('crystal').quaternion.toArray()];
test('scene falls, collides, and replays after a world restart',async t=>{
  const firstView=buildSceneV2(scene);
  const a=await createSceneSimulation(firstView,specs);
  t.after(()=>{a.dispose();firstView.dispose()});
  const trace=[];
  for(let i=0;i<60;i++) a.step();
  const saved=structuredClone(a.checkpoint());
  for(let i=0;i<60;i++){
    a.step();a.sample(1);
    trace.push(read(firstView));
  }
  ok(trace.at(-1)[1]>.44&&trace.at(-1)[1]<.5);
  a.dispose();
  const nextView=buildSceneV2(scene);
  const b=await createSceneSimulation(nextView,specs,{checkpoint:saved});
  t.after(()=>{b.dispose();nextView.dispose()});
  equal(b.tick,60);
  for(const sample of trace){
    b.step();b.sample(1);
    deepEqual(read(nextView),sample);
  }
  equal(b.tick,120);
});
test('fixed simulation ticks and interpolated poses are different responsibilities',async t=>{
  const view=buildSceneV2(scene);
  const sim=await createSceneSimulation(view,specs);
  t.after(()=>{sim.dispose();view.dispose()});
  const poses=[];
  for(let i=0;i<90;i++) {sim.advance(1/120);poses.push(read(view)[1]);}
  equal(sim.tick,45);
  ok(poses[15]<poses[14]&&poses[14]<poses[13]);
  ok(poses.every(y=>y>.40)&&poses.at(-1)>.46);
  await rejects(createSceneSimulation(view,[specs[0],specs[0]]),/unique root/);
});
test('fixed/dynamic bodies, capsule and spherical joints survive snapshot',async t=>{
  const a=await PhysicsWorld.create();
  t.after(()=>a.dispose());
  a.addRigidBody('anchor',{fixed:true,position:[0,3,0],shape:{kind:'box',halfExtents:[.2,.2,.2]}});
  a.addRigidBody('bob',{position:[0,2,0],velocity:[1,0,0],shape:{kind:'capsule',radius:.15,halfHeight:.2}});
  const okJoint=a.addSphericalJoint('anchor','bob',[0,0,0],[0,1,0]);
  ok(okJoint.isValid());
  throws(()=>a.addRigidBody('bob',{position:[0,2,0],shape:{kind:'sphere',radius:.1}}),/duplicate/);
  const b=await PhysicsWorld.restore(structuredClone(a.checkpoint()));
  t.after(()=>b.dispose());
  for(let i=0;i<120;i++){
    advanceFrame(a);advanceFrame(b);
    deepEqual(a.getRigidPose('bob'),b.getRigidPose('bob'));
  }
  const bob=a.getRigidPose('bob');
  ok(Math.abs(Math.hypot(bob.position[0],bob.position[1]-3,bob.position[2])-1)<.01);
});
