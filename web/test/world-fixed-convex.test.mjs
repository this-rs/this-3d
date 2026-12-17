import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';

const tetra={kind:'convexHull',points:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]]};
const plane={kind:'convexHull',points:[[0,0,0],[1,0,0],[0,1,0],[1,1,0]]};
const id='hull';
const node={id,position:[3,1,0],quaternion:[0,0,Math.SQRT1_2,Math.SQRT1_2],primitive:{kind:'sphere',radius:.2}};
const doc=(shape=tetra,body={},visual=node)=>({
  format:'this.world/1',scene:{version:'2',nodes:[visual]},
  simulation:{gravity:[0,0,0],bodies:[{id,mode:'fixed',shape,...body}]},
});
const make=async(t,source,options)=>{
  const world=await createWorld(source,options);
  t.after(()=>world.dispose());
  return world;
};
const ray={origin:[1,1.25,.25],direction:[1,0,0],maxDistance:5};
const aabbOnly={...ray,origin:[1,1.75,.75]};
const sweep={center:ray.origin,radius:.1,direction:ray.direction,maxDistance:ray.maxDistance};
const normal=[-1,1,1].map(x=>x/Math.sqrt(3));
const near=(got,want,tolerance)=>ok(Math.abs(got-want)<=tolerance,got+' != '+want);
const near3=(got,want,tol)=>want.forEach((v,i)=>near(got[i],v,tol));

test('real Web World observes a rotated convex volume, not the visual sphere or enclosing box',async t=>{
  const world=await make(t,doc());
  const frame=world.step(), checkpoint=world.checkpoint(), journal=world.journal();
  const hit=world.raycast(ray);
  equal(hit.id,id);equal(hit.tick,frame.tick);
  near(hit.distance,1.5,1e-5);near3(hit.position,[2.5,1.25,.25],1e-5);near3(hit.normal,normal,1e-5);
  equal(world.raycast(aabbOnly),undefined);
  const box=await make(t,doc({kind:'box',halfExtents:[.5,.5,.5]},{},{...node,position:[2.5,1.5,.5],quaternion:[0,0,0,1]}));
  near(box.raycast(aabbOnly).distance,1,1e-5);

  const swept=world.sweepSphere(sweep);
  equal(swept.id,id);equal(swept.part,0);equal(swept.mode,'fixed');equal(swept.initialOverlap,false);
  near(swept.distance,1.5-.1*Math.sqrt(3),1e-4);
  near3(swept.normal,normal,1e-3);
  const center=[2.55,1.25,.25];
  const initial=world.sweepSphere({...sweep,center});
  deepEqual(initial,{id,mode:'fixed',part:0,tick:frame.tick,distance:0,center,initialOverlap:true,normal:null});
  const overlap=world.overlapSphere({center,radius:.01});
  deepEqual(overlap,{tick:frame.tick,hits:[{id,mode:'fixed',parts:[0]}],truncated:false});
  equal(world.raycast({...ray,mode:'dynamic'}),undefined);
  equal(world.sweepSphere({...sweep,excludeBodyIds:[id]}),undefined);
  deepEqual(world.checkpoint(),checkpoint);deepEqual(world.journal(),journal);

  const restored=await make(t,doc(),{snapshot:checkpoint});
  deepEqual(restored.raycast(ray),hit);
  deepEqual(restored.sweepSphere(sweep),swept);
  deepEqual(restored.overlapSphere({center,radius:.01}),overlap);
  deepEqual(restored.checkpoint(),checkpoint);
});

test('reject bad scope and degenerate shapes before allocating a World or body',async t=>{
  const bad=[
    doc(plane),doc(tetra,{mode:'dynamic'}),doc(tetra,{mode:'kinematic'}),doc(tetra,{sensor:true}),
    doc(tetra,{velocity:[0,0,0]}),doc(tetra,{}, {...node,scale:2}),
    doc({kind:'compound',parts:[{shape:tetra}]}),doc({...tetra,asset:'other'}),
  ];
  const original=PhysicsWorld.create;
  let worlds=0;
  PhysicsWorld.create=async (...args)=>{worlds++;return original.call(PhysicsWorld,...args);};
  try {
    for(const source of bad) await rejects(createWorld(source),/shape/i);
    equal(worlds,0);
  } finally { PhysicsWorld.create=original; }

  const physics=await PhysicsWorld.create();
  t.after(()=>physics.dispose());
  const before=physics.checkpoint();
  let allocations=0;
  const createBody=physics.world.createRigidBody.bind(physics.world);
  physics.world.createRigidBody=(...args)=>{allocations++;return createBody(...args);};
  const spec={position:[3,1,0],fixed:true,shape:tetra};
  for(const invalid of [
    {...spec,shape:plane}, {...spec,fixed:false}, {...spec,sensor:true}, {...spec,velocity:[0,0,0]},
    {...spec,shape:{kind:'compound',parts:[{shape:tetra}]}},
  ]) throws(()=>physics.addRigidBody(id,invalid),/shape/i);
  equal(allocations,0);equal(physics.getRigidPose(id),undefined);deepEqual(physics.checkpoint(),before);
  let reads=0;
  physics.addRigidBody(id,{...spec,shape:{
    kind:'convexHull',get points(){return ++reads===1?tetra.points:plane.points;},
  }});
  equal(reads,1);equal(allocations,1);ok(physics.getRigidPose(id));

  const second='other';
  physics.addRigidBody(second,{position:[3,1,0],shape:{kind:'sphere',radius:.1}});
  const unchanged=physics.checkpoint(), o=[0,0,0], axis=[1,0,0];
  throws(()=>physics.addSphericalJoint(id,second,o,o),/does not support joints/);
  throws(()=>physics.addRevoluteJoint(id,second,o,o,axis,axis),/does not support joints/);
  throws(()=>physics.addPrismaticJoint(id,second,o,o,axis,[-1,1]),/does not support joints/);
  deepEqual(physics.checkpoint(),unchanged);
  const jointDoc=doc();
  jointDoc.scene.nodes.push({id:second,position:[3,1,0],primitive:{kind:'sphere'}});
  jointDoc.simulation.bodies.push({id:second,mode:'dynamic',shape:{kind:'sphere',radius:.1}});
  jointDoc.simulation.joints=[{a:id,b:second,anchorA:o,anchorB:o}];
  await rejects(createWorld(jointDoc),/does not support joints/);
});

test('reject a different convex source or previous build checkpoint',async t=>{
  const source=doc(), world=await make(t,source), saved=world.checkpoint();
  const changed=structuredClone(source);
  changed.simulation.bodies[0].shape.points[3][2]=.9;
  await rejects(createWorld(changed,{snapshot:saved}),/does not match world document/);
  const old={...saved,physics:{...saved.physics,producer:'this-3d.web-checkpoint-producer/1:sha256:eaa80fe4764a8356ea86db2ca6009b8f83faace6a8e1b6665582ef5d9997e07c'}};
  await rejects(createWorld(source,{snapshot:old}),/producer does not match this build/);
});
