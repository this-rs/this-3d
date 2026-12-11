import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {advanceFrame, PhysicsWorld} from '@this-rs/3d/physics';
import {samplePrescribedFluid} from '@this-rs/3d/prescribed-fluid';

const near=(actual,expected,tol=1e-10)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected} (±${tol})`);
const water={surfaceY:0,density:1000,gravity:10};
const sphere=(center,radius=1,centerOfMass=center)=>({sphere:{center,radius},centerOfMass});

test('dry, hemispherical, quarter-depth and fully immersed sphere have analytical volume/centroid',()=>{
  const dry=samplePrescribedFluid(water,sphere([0,1,0]));
  deepEqual(dry,{displacedVolume:0,submergedFraction:0,centerOfBuoyancy:null,
    buoyancy:[0,0,0],drag:[0,0,0],force:[0,0,0],torque:[0,0,0]});
  const half=samplePrescribedFluid(water,sphere([0,0,0]));
  near(half.displacedVolume,2*Math.PI/3);
  near(half.submergedFraction,.5);
  deepEqual(half.centerOfBuoyancy,[0,-3/8,0]);
  near(half.force[1],20000*Math.PI/3);
  deepEqual(half.torque,[0,0,0]);

  const shallow=samplePrescribedFluid(water,sphere([3,.5,2]));
  near(shallow.displacedVolume,5*Math.PI/24);
  near(shallow.centerOfBuoyancy[1],-7/40);
  deepEqual([shallow.centerOfBuoyancy[0],shallow.centerOfBuoyancy[2]],[3,2]);

  const full=samplePrescribedFluid(water,sphere([0,-1,0]));
  near(full.displacedVolume,4*Math.PI/3);
  equal(full.submergedFraction,1);
  deepEqual(full.centerOfBuoyancy,[0,-1,0]);
  near(full.force[1],40000*Math.PI/3);
  const almostFull=samplePrescribedFluid(water,sphere([0,-1+1e-7,0]));
  near(almostFull.displacedVolume,full.displacedVolume,1e-12);
  near(almostFull.centerOfBuoyancy[1],-1,2e-7);
});

test('off-centre buoyancy creates the expected right-handed moment without mutating input',()=>{
  const body=sphere([1,0,0],1,[0,0,2]);
  const before=structuredClone(body);
  const result=samplePrescribedFluid(water,body);
  const lift=20000*Math.PI/3;
  near(result.torque[0],2*lift);
  near(result.torque[1],0);
  near(result.torque[2],lift);
  result.centerOfBuoyancy[0]=100;
  deepEqual(body,before);
  near(samplePrescribedFluid(water,body).torque[2],lift);
});

test('drag responds to point velocity, current and submerged fraction; cap bounds magnitude',()=>{
  const body={...sphere([0,0,0]),angularVelocity:[0,0,8]};
  const medium={...water,current:[1,0,0],linearDrag:20};
  // At y=−3/8 m angular motion supplies +3 m/s along x.
  // Relative to +1 m/s current and half immersed, the force is −20 N.
  const result=samplePrescribedFluid(medium,body);
  near(result.drag[0],-20);
  near(result.torque[2],-7.5);
  near(samplePrescribedFluid({...medium,maxDragForce:4},body).drag[0],-4);
  const matching=samplePrescribedFluid(medium,{...sphere([0,0,0]),linearVelocity:[1,0,0]});
  deepEqual(matching.drag,[0,0,0]);
  const oblique=samplePrescribedFluid({...medium,current:[3,0,4],maxDragForce:5},sphere([0,0,0]));
  near(Math.hypot(...oblique.drag),5);
  near(oblique.drag[0],3);near(oblique.drag[2],4);
});

test('malformed or out-of-range SI inputs are rejected before sampling',()=>{
  const body=sphere([0,0,0]);
  for(const spec of [{density:-1},{surfaceY:NaN},{gravity:Infinity},{current:[0,,0]},{linearDrag:-1},{maxDragForce:Infinity}]){
    throws(()=>samplePrescribedFluid({...water,...spec},body),RangeError);
  }
  for(const spec of [{centerOfMass:[0,0]},{sphere:{center:[0,0,0],radius:0}},{angularVelocity:[0,0,1001]}]){
    throws(()=>samplePrescribedFluid(water,{...body,...spec}),RangeError);
  }
  throws(()=>samplePrescribedFluid(water,{sphere:body.sphere}),RangeError);
});

test('public fluid sampler drives a real headless rigid body to Archimedes equilibrium',async t=>{
  const physics=await PhysicsWorld.create();
  t.after(()=>physics.dispose());
  const radius=.5, surfaceY=3, density=50, liquidDensity=100;
  const body=physics.addRigidBody('float',{position:[0,3.35,0],shape:{kind:'sphere',radius},density});
  const medium={surfaceY,density:liquidDensity,linearDrag:220,maxDragForce:1000};
  const vec=({x,y,z})=>[x,y,z];
  const point=([x,y,z])=>({x,y,z});
  for(let tick=0;tick<600;tick++){
    const center=physics.getRigidPose('float').position;
    const fluid=samplePrescribedFluid(medium,{...sphere(center,radius),
      linearVelocity:vec(body.linvel()),angularVelocity:vec(body.angvel())});
    body.resetForces(false);body.resetTorques(false);
    body.addForce(point(fluid.force),true);
    body.addTorque(point(fluid.torque),true);
    advanceFrame(physics);
  }
  const center=physics.getRigidPose('float').position;
  const settled=samplePrescribedFluid(medium,sphere(center,radius));
  // Archimedes: 50/100 density ratio => 1/2 submerged; symmetry puts centre at the surface.
  near(center[1],surfaceY,.003);
  near(body.linvel().y,0,.005);
  near(settled.submergedFraction,density/liquidDensity,.005);
  const mass=density*4*Math.PI*radius**3/3;
  near(settled.buoyancy[1],mass*9.81,1);
  t.diagnostic(JSON.stringify({heightM:center[1],speedMps:body.linvel().y,
    submergedFraction:settled.submergedFraction,buoyancyN:settled.buoyancy[1],bodyWeightN:mass*9.81}));
});

test('real material densities are accepted: wood floats at 60%, steel sinks',async t=>{
  const physics=await PhysicsWorld.create();
  t.after(()=>physics.dispose());
  const radius=.5, liquid={surfaceY:3,density:1000,linearDrag:2000};
  const vec=({x,y,z})=>[x,y,z], point=([x,y,z])=>({x,y,z});
  const bodies=[['wood',600,0],['steel',7800,3]].map(([id,density,x])=>
    ({id,x,body:physics.addRigidBody(id,{position:[x,3,0],shape:{kind:'sphere',radius},density})}));
  for(let tick=0;tick<900;tick++){
    for(const {id,body} of bodies){
      const center=physics.getRigidPose(id).position;
      const fluid=samplePrescribedFluid(liquid,{...sphere(center,radius),linearVelocity:vec(body.linvel())});
      body.resetForces(false);
      body.addForce(point(fluid.force),true);
    }
    advanceFrame(physics);
  }
  const wood=samplePrescribedFluid(liquid,sphere(physics.getRigidPose('wood').position,radius));
  near(wood.submergedFraction,.6,.005);
  near(physics.getRigidPose('steel').position[1],radius,.01);
  near(bodies[0].body.mass(),600*4*Math.PI*radius**3/3,.1);
  throws(()=>physics.addRigidBody('too-dense',{position:[0,9,0],shape:{kind:'sphere',radius},density:25001}),TypeError);
});
