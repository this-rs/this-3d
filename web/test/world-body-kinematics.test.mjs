import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

const near=(actual,expected,tolerance=1e-5)=>ok(Math.abs(actual-expected)<=tolerance,
  `${actual} ≉ ${expected} (±${tolerance})`);
const nearVector=(actual,expected,tolerance)=>actual.forEach((v,i)=>near(v,expected[i],tolerance));
const sphere={kind:'sphere',radius:.25};
const box={kind:'box',halfExtents:[.5,.25,.125]};
const density=10, theta=Math.PI/4, localX=.4, origin=[1,3,2];
const mass=density*8*box.halfExtents.reduce((p,x)=>p*x,1);
const [a,b,c]=box.halfExtents;
const [ix,iy,iz]=[3/(mass*(b*b+c*c)),3/(mass*(a*a+c*c)),3/(mass*(a*a+b*b))];
const diagonal=(ix+iy)/2, offDiagonal=(ix-iy)/2;

const doc={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'payload',position:origin,rotation:[0,0,45],primitive:{kind:'sphere'}},
    {id:'anchor',position:[-6,3,0],primitive:{kind:'sphere'}},
    {id:'platform',position:[-3,3,7],primitive:{kind:'sphere'}},
    {id:'pilot',position:[4,0,0],primitive:{kind:'sphere'}},
  ]},
  simulation:{gravity:[0,0,0],actors:[{id:'pilot'}],bodies:[
    {id:'payload',mode:'dynamic',density,
      shape:{kind:'compound',parts:[{position:[localX,0,0],shape:box}]}},
    {id:'anchor',mode:'fixed',shape:sphere},
    {id:'platform',mode:'kinematic',shape:sphere},
  ]},
};

test('read-only public state separates the authored origin and physical mass centre at tick zero',async t=>{
  const world=await createWorld(doc);
  t.after(()=>world.dispose());
  const before=world.checkpoint();
  const state=world.rigidBodyKinematics('payload');
  equal(state.tick,0);
  equal(state.id,'payload');
  near(state.mass,mass);
  deepEqual(world.pose('payload').position,origin);
  nearVector(state.centerOfMass,[1+localX*Math.cos(theta),3+localX*Math.sin(theta),2]);
  deepEqual(state.linearVelocity,[0,0,0]);
  deepEqual(state.angularVelocity,[0,0,0]);
  nearVector(state.worldInverseInertia[0],[diagonal,offDiagonal,0]);
  nearVector(state.worldInverseInertia[1],[offDiagonal,diagonal,0]);
  nearVector(state.worldInverseInertia[2],[0,0,iz]);
  deepEqual(world.checkpoint(),before);
  deepEqual(world.journal(),[]);

  const expected=structuredClone(state);
  state.centerOfMass[0]=200;
  state.linearVelocity[0]=200;
  state.angularVelocity[2]=200;
  state.worldInverseInertia[0][0]=200;
  for(let i=0;i<5;i++){world.pose('pilot');world.actor('pilot').observe();}
  deepEqual(world.rigidBodyKinematics('payload'),expected);
  // A later backend query cannot mutate a previously returned value.
  deepEqual(expected,world.rigidBodyKinematics('payload'));
});

test('world-space mass and inverse inertia predict the one-tick response and survive checkpoint',async t=>{
  const world=await createWorld(doc);
  t.after(()=>world.dispose());
  const tickDelta=1/60;
  const force=[3,0,0], torque=[.002,0,0];
  const initial=world.rigidBodyKinematics('payload');
  const held=structuredClone(initial);
  world.step([],{wrenches:[{body:'payload',atTick:world.tick,force,torque}]});
  const sampled=world.rigidBodyKinematics('payload');
  equal(sampled.tick,1);
  nearVector(sampled.linearVelocity,[force[0]*tickDelta/mass,0,0],1e-6);
  nearVector(sampled.angularVelocity,[diagonal*torque[0]*tickDelta,offDiagonal*torque[0]*tickDelta,0],2e-6);
  deepEqual(initial,held);
  const restored=await createWorld(doc,{snapshot:world.checkpoint()});
  t.after(()=>restored.dispose());
  deepEqual(restored.rigidBodyKinematics('payload'),sampled);
  deepEqual(restored.step(),world.step());
  deepEqual(restored.rigidBodyKinematics('payload'),world.rigidBodyKinematics('payload'));
});

test('non-dynamic, unknown and despawned IDs have no kinematics; disposed world is rejected',async t=>{
  const falling=structuredClone(doc);
  falling.scene.nodes[0].position=[40,-4.01,0];
  const world=await createWorld(falling);
  t.after(()=>world.dispose());
  for(const id of ['anchor','platform','pilot','missing'])equal(world.rigidBodyKinematics(id),undefined);
  equal('rigidBodyKinematics' in world.actor('pilot'),false);
  ok(world.rigidBodyKinematics('payload'));
  equal(world.step().despawned[0].id,'payload');
  equal(world.rigidBodyKinematics('payload'),undefined);
  world.dispose();
  throws(()=>world.rigidBodyKinematics('payload'),/disposed/i);
});
