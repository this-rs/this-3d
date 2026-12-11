import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP as dt} from '@this-rs/3d/motion';

const radius=.25, density=100, mass=density*4*Math.PI*radius**3/3, inertia=.4*mass*radius**2;
const document=({wall=false,rotated=false}={})=>({
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'body',position:[0,3,0],primitive:{kind:'sphere'},...(rotated?{rotation:[0,0,90]}:{})},
    ...(wall?[{id:'wall',position:[.6,3,0],primitive:{kind:'box'}}]:[]),
  ]},
  simulation:{gravity:[0,0,0],bodies:[
    {id:'body',mode:'dynamic',density,shape:{kind:'sphere',radius}},
    ...(wall?[{id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.05,2,2]}}]:[]),
  ]},
});
const spec={body:'body',localAnchor:[0,0,0],target:[1,3,0],
  stiffness:300,damping:90,maxForce:100,maxTorque:100};
const next=(world,request=spec)=>world.step([],{wrenches:[world.pointSpring(request)]});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected} (±${tol})`);

test('sample is read-only, centred response matches a fixed-step reference, and release coasts',async t=>{
  const world=await fresh(t,document());
  const before=world.checkpoint();
  const request={...spec,stiffness:70,damping:20};
  const sampled=world.pointSpring(request);
  // First tick, v=0 and extension=1. Implicit radial spring against fixed target.
  const expected=70/(1+(20+70*dt)*dt/mass);
  near(sampled.force[0],expected,1e-5);
  deepEqual(sampled.torque,[0,0,0]);
  sampled.force[0]=0;
  near(world.pointSpring(request).force[0],expected,1e-5);
  deepEqual(world.checkpoint(),before);
  deepEqual(world.journal(),[]);
  next(world,request);
  near(world.rigidBodyKinematics('body').linearVelocity[0],expected*dt/mass,1e-6);
  for(let i=0;i<34;i++)next(world);
  const old=world.rigidBodyKinematics('body');
  ok(old.centerOfMass[0]>.7&&old.centerOfMass[0]<1);
  ok(old.linearVelocity[0]>.1);
  for(let i=0;i<4;i++)ok(!Object.hasOwn(world.step(),'wrenches'));
  const released=world.rigidBodyKinematics('body');
  near(released.linearVelocity[0],old.linearVelocity[0],1e-6);
  near(released.centerOfMass[0]-old.centerOfMass[0],old.linearVelocity[0]*dt*4,1e-5);
});

test('rotated attachment applies the correct signed COM moment and coupled caps',async t=>{
  const world=await fresh(t,document({rotated:true}));
  // Local +X rotates to world +Y, so a +X force applies a -Z moment.
  const request={...spec,localAnchor:[.5,0,0],target:[1,3.5,0],maxTorque:10};
  const uncapped=world.pointSpring({...request,stiffness:70,damping:20,maxForce:1000,maxTorque:1000});
  const response=1/mass+.5**2/inertia;
  near(uncapped.force[0],70/(1+(20+70*dt)*dt*response),1e-5);
  const initial=world.pointSpring(request);
  near(initial.force[0],20,1e-5);
  near(initial.torque[2],-10,1e-5);
  ok(Math.hypot(...initial.force)<=100&&Math.hypot(...initial.torque)<=10);
  next(world,request);
  const state=world.rigidBodyKinematics('body');
  near(state.linearVelocity[0],20*dt/mass,1e-6);
  near(state.angularVelocity[2],-10*dt/inertia,1e-5);
  deepEqual(world.pointSpring({...request,maxForce:0}).force,[0,0,0]);
});

test('bounded handle pushing toward a hidden target cannot teleport past a thick wall',async t=>{
  const world=await fresh(t,document({wall:true}));
  const request={...spec,target:[1.5,3,0]};
  let max=0;
  for(let i=0;i<140;i++){
    const receipt=next(world,request);
    ok(receipt.wrenches[0].force[0]>0);
    max=Math.max(max,world.pose('body').position[0]);
  }
  // Body centre can reach x=.6-.05-.25=.30 m at the left wall face.
  ok(max>.27&&max<.32,`max x ${max}`);
  ok(world.rigidBodyKinematics('body').centerOfMass[0]<.32);
});

test('moving-target wrenches replay exactly across checkpoint; invalid/stale samples cannot mutate World',async t=>{
  const source=document(), live=await fresh(t,source), replay=await fresh(t,source);
  const snapshot=live.checkpoint();
  throws(()=>live.pointSpring({...spec,body:'other'}),/live dynamic body/);
  throws(()=>live.pointSpring({...spec,target:[1,,0]}),/bounds/);
  throws(()=>live.pointSpring({...spec,maxTorque:Infinity}),/bounds/);
  throws(()=>live.pointSpring({...spec,localAnchor:[200,0,0]}),/bounds/);
  deepEqual(live.checkpoint(),snapshot);
  let restored;
  for(let i=0;i<80;i++){
    const request={...spec,target:[.5+i*dt,3,0],targetVelocity:[1,0,0]};
    const prepared=live.pointSpring(request);
    const receipt=i<65?live.step([],{wrenches:[prepared]}):live.step();
    equal(Object.hasOwn(receipt,'wrenches'),i<65);
    const before=live.checkpoint();
    throws(()=>live.step([],{wrenches:[prepared]}),/stale/);
    deepEqual(live.checkpoint(),before);
    for(const world of restored?[replay,restored]:[replay]){
      deepEqual(world.step(receipt.commands,{wrenches:receipt.wrenches}),receipt);
      deepEqual(world.rigidBodyKinematics('body'),live.rigidBodyKinematics('body'));
    }
    if(i===28)restored=await fresh(t,source,{snapshot:live.checkpoint()});
  }
  ok(live.pose('body').position[0]>1);
});

test('gravity requires enough upward force to lift; a held load balances mg and falls after release',async t=>{
  const source=document(), g=9.81, weight=mass*g;
  source.scene.nodes[0].position=[0,radius,0];
  source.simulation.gravity=[0,-g,0];
  const weak=await fresh(t,source), strong=await fresh(t,source);
  const target=[0,2.8,0], stiffness=300;
  const limited={...spec,target,stiffness,maxForce:60};
  const sufficient={...limited,maxForce:150};
  ok(60<weight&&150>weight);
  const baseline=weak.pose('body').position[1];
  let maxWeak=baseline;
  for(let i=0;i<180;i++){
    const weakReceipt=next(weak,limited);
    near(weakReceipt.wrenches[0].force[1],60,1e-6);
    maxWeak=Math.max(maxWeak,weak.pose('body').position[1]);
    next(strong,sufficient);
  }
  ok(maxWeak<baseline+.005,'a capped force smaller than weight cannot lift from support');
  const held=strong.rigidBodyKinematics('body');
  const loaded=next(strong,sufficient);
  // m g is computed from authored density and analytical sphere volume.
  // The sampler freezes the other forces in its predictor. Its radial
  // implicit denominator therefore increases the static extension needed
  // to make the applied load equal mg, even though measured velocity is zero.
  const implicitDenominator=1+(sufficient.damping+stiffness*dt)*dt/mass;
  near(held.centerOfMass[1],target[1]-weight*implicitDenominator/stiffness,.005);
  near(held.linearVelocity[1],0,.001);
  near(loaded.wrenches[0].force[1],weight,.15);
  const release=strong.rigidBodyKinematics('body');
  for(let tick=0;tick<15;tick++)ok(!Object.hasOwn(strong.step(),'wrenches'));
  const fallen=strong.rigidBodyKinematics('body');
  near(fallen.linearVelocity[1],release.linearVelocity[1]-g*15*dt,.001);
  ok(fallen.centerOfMass[1]<release.centerOfMass[1]-.25);
});
