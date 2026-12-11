import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {createReciprocalDrag1D} from '@this-rs/3d/reciprocal-drag';
import {createWorld} from '@this-rs/3d/world';

const spec={bodyMass:2,fluidMass:8,dragCoefficient:1.6,initialBodyVelocity:1};
const near=(actual,expected,tol)=>{
  ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected} (±${tol})`);
};
const momentum=s=>s.bodyMass*s.bodyVelocity+s.fluidMomentum;
const energy=s=>.5*(s.bodyMass*s.bodyVelocity**2+s.fluidMass*s.fluidVelocity**2);

test('one second of reciprocal exchange in an actual World follows a closed two-mass oracle',async t=>{
  const coupled=await createReciprocalDrag1D(spec);t.after(()=>coupled.dispose());
  // An independently created World must agree when fed only accepted forces,
  // not a re-evaluation of the coupling rule.
  const source={format:'this.world/1',scene:{version:'2',nodes:[
    {id:'body',position:[0,2,0],primitive:{kind:'box',width:1,height:1,depth:1}},
  ]},simulation:{gravity:[0,0,0],bodies:[
    {id:'body',mode:'dynamic',density:2,shape:{kind:'box',halfExtents:[.5,.5,.5]},velocity:[1,0,0]},
  ]}};
  const replay=await createWorld(source,{journalLimit:0});t.after(()=>replay.dispose());
  const dt=1/60;
  let previous=coupled.state();
  equal(previous.bodyMass,2);
  for(let tick=0;tick<60;tick++){
    const receipt=coupled.step(tick),after=coupled.state();
    equal(receipt.tick,tick+1);
    equal(receipt.world.tick,after.tick);
    equal(receipt.bodyImpulse,-receipt.fluidImpulse);
    equal(after.fluidMomentum,previous.fluidMomentum+receipt.fluidImpulse);
    deepEqual(receipt.world.wrenches,[{atTick:tick,body:'body',force:[receipt.bodyImpulse/dt,0,0],torque:[0,0,0]}]);
    deepEqual(replay.step(receipt.world.commands,{wrenches:receipt.world.wrenches}),receipt.world);
    const rigid=replay.rigidBodyKinematics('body');
    equal(rigid.linearVelocity[0],after.bodyVelocity);
    equal(rigid.centerOfMass[0],after.bodyPosition);
    ok(receipt.bodyImpulse<0&&after.bodyPosition>previous.bodyPosition);
    near(momentum(after),2,2e-6);
    ok(energy(after)<energy(previous),'linear drag must remove kinetic energy');
    previous=after;
  }
  // With these masses and drag, the relative speed decays as exp(-t);
  // the mass-weighted centre velocity is the initial 2/10 m/s.
  const decay=Math.exp(-1);
  const u=.2+.8*decay, v=.2-.2*decay;
  near(previous.bodyVelocity,u,2e-6);
  near(previous.fluidVelocity,v,2e-6);
  near(energy(previous),u*u+4*v*v,2e-6);
  deepEqual(replay.checkpoint(),coupled.checkpoint().world);
});

test('zero drag and equal speeds both produce no accepted wrench or fluid reaction',async t=>{
  for(const options of [{...spec,dragCoefficient:0},{...spec,initialFluidVelocity:1},
    {...spec,fluidMass:1.23456789,initialBodyVelocity:.1,initialFluidVelocity:.1},
    {...spec,fluidMass:7.3,initialBodyVelocity:-.1,initialFluidVelocity:-.1}]){
    const c=await createReciprocalDrag1D(options);t.after(()=>c.dispose());
    const before=c.state();
    for(let i=0;i<60;i++){
      const {tick,bodyImpulse,fluidImpulse,world}=c.step(i);
      equal(tick,i+1);equal(bodyImpulse,0);equal(fluidImpulse,0);
      ok(!Object.hasOwn(world,'wrenches'));
    }
    const after=c.state();
    equal(after.bodyVelocity,before.bodyVelocity);
    equal(after.fluidMomentum,before.fluidMomentum);
    near(after.bodyPosition,before.bodyVelocity,1e-5);
  }
});

test('paired checkpoint replays exchange exactly once; stale and invalid requests are atomic',async t=>{
  const direct=await createReciprocalDrag1D(spec);t.after(()=>direct.dispose());
  for(let i=0;i<30;i++)direct.step(i);
  const saved=direct.checkpoint();
  const restored=await createReciprocalDrag1D({...spec,snapshot:structuredClone(saved)});
  t.after(()=>restored.dispose());
  deepEqual(restored.state(),direct.state());
  for(const bad of [29,31,NaN,null,undefined])throws(()=>restored.step(bad),/stale or invalid/);
  deepEqual(restored.checkpoint(),saved);
  for(let i=30;i<60;i++){
    deepEqual(restored.step(i),direct.step(i));
    const once=restored.checkpoint();
    throws(()=>restored.step(i),/stale or invalid/);
    deepEqual(restored.checkpoint(),once);
    deepEqual(restored.state(),direct.state());
  }
  deepEqual(restored.checkpoint(),direct.checkpoint());
  await rejects(createReciprocalDrag1D({...spec,fluidMass:4,snapshot:saved}),/checkpoint/);
  await rejects(createReciprocalDrag1D({...spec,snapshot:{...saved,tick:29}}),/checkpoint/);
  await rejects(createReciprocalDrag1D({...spec,snapshot:{...saved,fluidMomentum:Infinity}}),/checkpoint/);
});

test('configuration is bounded and coupled state cannot be accessed once disposed',async()=>{
  for(const bad of [{bodyMass:0},{fluidMass:-1},{dragCoefficient:-1},{dragCoefficient:1001},
    {initialBodyVelocity:Infinity},{initialFluidVelocity:101}]){
    await rejects(createReciprocalDrag1D({...spec,...bad}),/Invalid reciprocal drag/);
  }
  const c=await createReciprocalDrag1D(spec);
  c.dispose();c.dispose();
  for(const action of [()=>c.state(),()=>c.checkpoint(),()=>c.step(0)])throws(action,/disposed/);
});

test('a distinct sub-f32 authored speed is not silently discarded',async t=>{
  const c=await createReciprocalDrag1D({...spec,initialBodyVelocity:.1,initialFluidVelocity:.100000002});
  t.after(()=>c.dispose());
  const receipt=c.step(0);
  ok(receipt.bodyImpulse>0);
  equal(receipt.fluidImpulse,-receipt.bodyImpulse);
  equal(receipt.world.wrenches.length,1);
});
