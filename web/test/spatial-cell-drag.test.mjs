import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';
import {createSpatialWaterExchange1D} from '@this-rs/3d/spatial-water-exchange';

const dt=1/60;
const spec={cellWidth:.2,density:10,bodyMass:2,initialBodyVelocity:.1,depth:Array(81).fill(.7),
  discharge:Array(81).fill(-.21),dragCoefficient:8};
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected}`);
const waterMomentum=(s,{density,cellWidth})=>s.water.discharge.reduce((sum,q)=>sum+q*cellWidth*density,0);
const momentum=(s,options)=>s.bodyMass*s.bodyVelocity+waterMomentum(s,options);

test('one automatic drag tick matches an independent two-mass source solution and fluid flux replay',async t=>{
  for(const sign of [1,-1]){
    const options={...spec,initialBodyVelocity:sign*.1,discharge:spec.discharge.map(q=>sign*q)};
    const model=await createSpatialWaterExchange1D(options);t.after(()=>model.dispose());
    const before=model.state();
    const u=before.bodyVelocity, v=before.water.discharge[40]/before.water.depth[40];
    equal(u,Math.fround(options.initialBodyVelocity));
    ok(u!==options.initialBodyVelocity,'oracle must use the actual f32 World speed');
    const m=before.bodyMass, M=options.density*options.cellWidth*before.water.depth[40], total=m+M;
    const barycentric=(m*u+M*v)/total;
    const relative=(u-v)*Math.exp(-options.dragCoefficient*(1/m+1/M)*dt);
    const expectedBody=barycentric+M/total*relative;
    const expectedWater=barycentric-m/total*relative;
    const J=M*(expectedWater-v);
    const receipt=await model.step(0);
    const after=model.state();
    equal(receipt.tick,after.tick);equal(receipt.cell,40);
    ok(receipt.waterImpulse*sign>0);
    equal(receipt.bodyImpulse,-receipt.waterImpulse);
    near(receipt.waterImpulse,J,1e-14);
    near(receipt.measuredBodyImpulse,-J,1e-7);
    near(after.bodyVelocity,expectedBody,5e-8);
    near(waterMomentum(after,options)-waterMomentum(before,options),J,1e-12);
    near(momentum(after,options),momentum(before,options),1e-7);
    ok(m*expectedBody**2+M*expectedWater**2<m*u*u+M*v*v);
    // Reconstruct independent post-source q, then integrate only homogeneous flux.
    const manual=options.discharge.slice();manual[40]+=J/(options.density*options.cellWidth);
    const transport=createShallowWater1D({cellWidth:options.cellWidth,depth:options.depth,discharge:manual});
    transport.advance(dt);
    for(const key of ['depth','discharge']){
      const exact=transport.state()[key];
      after.water[key].forEach((value,i)=>near(value,exact[i],2e-15));
    }
  }
});

test('disabled, equal actual speeds and dry contact use no wrench',async t=>{
  const centered=depth=>Array.from({length:81},(_,i)=>i===40?depth:1);
  for(const options of [
    {...spec,dragCoefficient:0},
    {...spec,depth:Array(81).fill(1),discharge:Array(81).fill(Math.fround(.1))},
    {...spec,depth:centered(0),discharge:centered(0).map(h=>-.2*h)},
    {...spec,depth:centered(5e-7),discharge:centered(5e-7).map(h=>-.2*h)},
  ]){
    const model=await createSpatialWaterExchange1D(options);
    const control=await createSpatialWaterExchange1D({...options,dragCoefficient:undefined});
    t.after(()=>{model.dispose();control.dispose();});
    const receipt=await model.step(0);
    deepEqual(receipt,await control.step(0));
    equal(receipt.waterImpulse,0);
    equal(receipt.measuredBodyImpulse,0);
    ok(!Object.hasOwn(receipt.world,'wrenches'));
    deepEqual(model.state(),control.state());
  }
});

test('local automatic exchange propagates, preserves the paired momentum budget and restores exactly',async t=>{
  const model=await createSpatialWaterExchange1D(spec);
  t.after(()=>model.dispose());
  const total=momentum(model.state(),spec);
  const control=await createSpatialWaterExchange1D({...spec,dragCoefficient:0});
  t.after(()=>control.dispose());
  const first=await model.step(0);
  await control.step(0);
  equal(model.state().water.discharge[35],control.state().water.discharge[35]);
  ok(first.measuredBodyImpulse<0);
  for(let i=1;i<12;i++){
    await model.step(i);
    await control.step(i);
    near(momentum(model.state(),spec),total,3e-7);
  }
  const paired=model.checkpoint();
  const restored=await createSpatialWaterExchange1D({...spec,snapshot:paired});
  t.after(()=>restored.dispose());
  await rejects(createSpatialWaterExchange1D({...spec,dragCoefficient:0,snapshot:paired}),/checkpoint/);
  const before=restored.checkpoint();
  await rejects(restored.step(11),/stale/);
  await rejects(restored.step(12,0),/host impulse/);
  deepEqual(restored.checkpoint(),before);
  for(let i=12;i<30;i++){
    deepEqual(await restored.step(i),await model.step(i));
    await control.step(i);
    near(momentum(restored.state(),spec),total,3e-7);
  }
  deepEqual(restored.checkpoint(),model.checkpoint());
  const active=model.state(), quiet=control.state();
  ok(Math.abs(active.water.discharge[35]-quiet.water.discharge[35])>.005);
  ok(Math.abs(active.water.discharge[45]-quiet.water.discharge[45])>.005);
  equal(quiet.bodyVelocity,Math.fround(.1));
});

test('unsafe computed speed or coefficients fail without publishing either staged state',async t=>{
  for(const dragCoefficient of [-1,1001,NaN,null]){
    await rejects(createSpatialWaterExchange1D({...spec,dragCoefficient}),/dragCoefficient/);
  }
  const model=await createSpatialWaterExchange1D({...spec,density:1000,depth:Array(81).fill(1),
    discharge:Array(81).fill(500),dragCoefficient:1000});
  t.after(()=>model.dispose());
  const before=model.checkpoint();
  await rejects(model.step(0),/predicted body speed/);
  deepEqual(model.checkpoint(),before);
});

test('tiny true relative speeds are not clipped and need not change rounded Rapier speed',async t=>{
  const u=Math.fround(.1), q=u+1e-10;
  const model=await createSpatialWaterExchange1D({...spec,depth:Array(81).fill(1),discharge:Array(81).fill(q)});
  t.after(()=>model.dispose());
  const receipt=await model.step(0);
  ok(receipt.waterImpulse<0&&Math.abs(receipt.waterImpulse)<1e-10);
  equal(receipt.measuredBodyImpulse,0);
  equal(model.state().bodyVelocity,u);
});
