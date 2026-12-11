import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP as dt} from '@this-rs/3d/motion';
import {samplePrescribedFluid, sampleStablePrescribedFluid} from '@this-rs/3d/prescribed-fluid';

const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected} (±${tol})`);
const current=[.25,0,0], medium={surfaceY:10,density:1000,gravity:0,current,linearDrag:100000,maxDragForce:1e6};
const source=(radius,density,speed)=>({
  format:'this.world/1',
  scene:{version:'2',nodes:[{id:'body',primitive:{kind:'sphere'},position:[0,4,0]}]},
  simulation:{gravity:[0,0,0],bodies:[{id:'body',mode:'dynamic',density,
    shape:{kind:'sphere',radius},velocity:[speed,0,0]}]},
});
const massOf=(radius,density)=>density*4*Math.PI*radius**3/3;
const apply=(world,fluid)=>world.step([],{wrenches:[{body:'body',atTick:world.tick,force:fluid.force,torque:fluid.torque}]});
const anchored=(state,radius)=>({...state,sphere:{center:state.centerOfMass,radius}});

test('one-tick drag on a light centred body avoids the explicit reversal and lowers fluid-frame energy',async t=>{
  const radius=.1,density=10,speed=2.25,mass=massOf(radius,density);
  const world=await createWorld(source(radius,density,speed));
  const explicit=await createWorld(source(radius,density,speed));
  t.after(()=>{world.dispose();explicit.dispose();});
  const old=explicit.rigidBodyKinematics('body');
  apply(explicit,samplePrescribedFluid(medium,anchored(old,radius)));
  ok(explicit.rigidBodyKinematics('body').linearVelocity[0]<current[0]-speed,
    'legacy explicit force reproducibly reverses slip well beyond the current');
  const relative0=speed-current[0];
  const initialEnergy=.5*mass*relative0**2;
  for(let i=0;i<5;i++){
    const state=world.rigidBodyKinematics('body');
    const before=state.linearVelocity[0]-current[0];
    const sample=sampleStablePrescribedFluid(medium,anchored(state,radius));
    const previousEnergy=.5*mass*before**2;
    apply(world,sample);
    const after=world.rigidBodyKinematics('body').linearVelocity[0]-current[0];
    ok(after>=-1e-7&&after<=before+1e-7);
    ok(.5*mass*after**2<=previousEnergy+1e-10);
    if(i===0){
      near(sample.drag[0],-.999*mass*relative0/dt,1e-5);
      near(after,relative0*.001,2e-6);
    }
  }
  const last=world.rigidBodyKinematics('body').linearVelocity[0]-current[0];
  ok(.5*mass*last**2<initialEnergy*1e-5);
});

test('one-tick off-centre drag uses rotational effective mass, not just linear mass',async t=>{
  const radius=.25,density=10,speed=1.25,lever=.5;
  const mass=massOf(radius,density), inertia=.4*mass*radius**2;
  const world=await createWorld(source(radius,density,speed));
  t.after(()=>world.dispose());
  const state=world.rigidBodyKinematics('body');
  const sphere={center:[state.centerOfMass[0],state.centerOfMass[1],state.centerOfMass[2]+lever],radius};
  const slip=speed-current[0];
  // A +Z lever and -X force create -Y torque. The frozen point's -X
  // response per impulse includes BOTH 1/m and lever²/I for a sphere.
  const projectedResponse=1/mass+lever*lever/inertia;
  const impulse=.999*slip/projectedResponse;
  const sample=sampleStablePrescribedFluid(medium,{...state,sphere});
  near(sample.drag[0],-impulse/dt,2e-6);
  near(sample.torque[1],-lever*impulse/dt,2e-6);
  ok(-sample.drag[0]*dt<.1*mass*slip,'translation-only cap substantially overcorrects this point');
  apply(world,sample);
  const actual=world.rigidBodyKinematics('body');
  near(actual.linearVelocity[0],speed-impulse/mass,2e-6);
  near(actual.angularVelocity[1],-lever*impulse/inertia,3e-6);
  const frozenPointSlip=actual.linearVelocity[0]-current[0]+lever*actual.angularVelocity[1];
  near(frozenPointSlip,.001*slip,3e-6);
  ok(frozenPointSlip>=0);
  const energyBefore=.5*mass*slip*slip;
  const energyAfter=.5*mass*(actual.linearVelocity[0]-current[0])**2+.5*inertia*actual.angularVelocity[1]**2;
  ok(energyAfter<energyBefore);
});

test('partial immersion, capped and zero drag remain well-defined; legacy output stays unchanged',()=>{
  const body={sphere:{center:[0,0,0],radius:1},centerOfMass:[0,-.375,0],mass:2,linearVelocity:[2,0,0],
    angularVelocity:[0,0,0],worldInverseInertia:[[1,0,0],[0,1,0],[0,0,1]]};
  const input={surfaceY:0,density:1000,linearDrag:20};
  const old=samplePrescribedFluid(input,body), stable=sampleStablePrescribedFluid(input,body);
  near(old.drag[0],-20,1e-12);
  near(stable.drag[0],-20/(1+10*dt/2),1e-12);
  deepEqual(stable.buoyancy,old.buoyancy);
  near(stable.submergedFraction,.5,1e-12);
  near(sampleStablePrescribedFluid({...input,maxDragForce:1},body).drag[0],-1,1e-12);
  deepEqual(sampleStablePrescribedFluid({...input,maxDragForce:0},body).drag,[0,0,0]);
  deepEqual(sampleStablePrescribedFluid({...input,surfaceY:-2},body).drag,[0,0,0]);
  deepEqual(sampleStablePrescribedFluid({...input,current:[2,0,0]},body).drag,[0,0,0]);
  equal(samplePrescribedFluid(input,{...body,mass:-1}).drag[0],old.drag[0]);
  throws(()=>sampleStablePrescribedFluid(input,{...body,mass:-1}),/mass/);
  throws(()=>sampleStablePrescribedFluid(input,{...body,angularVelocity:undefined}),/velocit/);
  throws(()=>sampleStablePrescribedFluid(input,{...body,worldInverseInertia:[[1,1,1],[1,1,-1],[1,-1,1]]}),/worldInverseInertia/);
});

test('rotated inverse inertia includes the cross term of an oblique lever',()=>{
  const body={sphere:{center:[0,1,1],radius:.1},centerOfMass:[0,0,0],mass:2,linearVelocity:[1.25,0,0],
    angularVelocity:[0,0,0],worldInverseInertia:[[2,0,0],[0,2,.75],[0,.75,1]]};
  const fluid={...medium,linearDrag:5};
  // r × u = [0,1,-1]; angular compliance is 2 + 1 - 2 × .75.
  const k=.5+2+1-1.5;
  const impulse=fluid.linearDrag*dt/(1+fluid.linearDrag*dt*k);
  const out=sampleStablePrescribedFluid(fluid,body);
  near(out.drag[0],-impulse/dt,1e-12);
  near(out.torque[1],-impulse/dt,1e-12);
  near(out.torque[2],impulse/dt,1e-12);
  ok(-impulse+.5*impulse*impulse*k<0);
});

test('inertia validation scales per axis and preserves valid singular tensors',()=>{
  const body={sphere:{center:[0,1,1],radius:.1},centerOfMass:[0,0,0],mass:2,linearVelocity:[1.25,0,0],
    angularVelocity:[0,0,0]};
  for(const tensor of [
    [[1e24,0,0],[0,0,1e15],[0,1e15,0]],
    [[1e24,0,0],[0,1e-20,1e-12],[0,1e-12,1e-20]],
  ])throws(()=>sampleStablePrescribedFluid(medium,{...body,worldInverseInertia:tensor}),/worldInverseInertia/);
  for(const tensor of [
    [[1e24,0,0],[0,0,0],[0,0,0]],
    [[0,0,0],[0,2,2],[0,2,2]],
    [[0,0,0],[0,2,Math.fround(2.0000002)],[0,Math.fround(2.0000002),2]],
  ])ok(sampleStablePrescribedFluid(medium,{...body,worldInverseInertia:tensor}).drag[0]<0);
});

test('stable sampler accepts the actual tensor of a rotated anisotropic Rapier body',async t=>{
  const authored=source(.1,10,1.25);
  authored.scene.nodes[0].rotation=[20,31,42];
  authored.simulation.bodies[0].shape={kind:'box',halfExtents:[.7,.1,.03]};
  const world=await createWorld(authored);
  t.after(()=>world.dispose());
  const state=world.rigidBodyKinematics('body');
  ok(Math.abs(state.worldInverseInertia[1][2])>1,'test requires tensor cross-coupling');
  const result=sampleStablePrescribedFluid(medium,{...state,sphere:{center:[0,4,.2],radius:.1}});
  ok(result.drag[0]<0);
  apply(world,result);
  ok(world.rigidBodyKinematics('body').angularVelocity.every(Number.isFinite));
});
