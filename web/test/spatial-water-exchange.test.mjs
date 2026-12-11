import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createSpatialWaterExchange1D} from '@this-rs/3d/spatial-water-exchange';

const spec={cellWidth:.2,density:1000,bodyMass:2,initialBodyVelocity:2,depth:Array(81).fill(1)};
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected}`);
const integrate=(cells,dx)=>cells.reduce((sum,value)=>sum+dx*value,0);
const momentum=s=>s.bodyMass*s.bodyVelocity+spec.density*integrate(s.water.discharge,spec.cellWidth);

test('real body reaction and spatial wave keep a flat periodic momentum budget',async t=>{
  const coupled=await createSpatialWaterExchange1D(spec),quiet=await createSpatialWaterExchange1D(spec);
  t.after(()=>{coupled.dispose();quiet.dispose();});
  const first=await coupled.step(0,1.25);
  await quiet.step(0);
  equal(first.cell,40);
  equal(first.bodyImpulse,-first.waterImpulse);
  equal(first.measuredBodyImpulse,-1.25);
  deepEqual(first.world.wrenches,[{atTick:0,body:'body',force:[-75,0,0],torque:[0,0,0]}]);
  equal(coupled.state().bodyVelocity,1.375);
  equal(coupled.state().water.discharge[32],0);
  near(spec.density*integrate(coupled.state().water.discharge,spec.cellWidth),1.25,1e-12);
  for(let i=1;i<60;i++){
    const receipt=await coupled.step(i);
    const state=coupled.state();
    equal(receipt.tick,receipt.world.tick);
    equal(receipt.tick,state.tick);
    equal(receipt.bodyImpulse,0);
    ok(!Object.hasOwn(receipt.world,'wrenches'));
    near(integrate(state.water.depth,spec.cellWidth),16.2,1e-12);
    near(momentum(state),4,2e-6);
    await quiet.step(i);
  }
  const state=coupled.state();
  equal(state.time,1);
  near(state.bodyPosition,1.379,5e-4);
  ok(state.water.discharge[32]>1e-5&&state.water.discharge[48]>1e-5);
  deepEqual(quiet.state().water.discharge,new Float64Array(81));
  equal(quiet.state().bodyVelocity,2);
});

test('one common checkpoint restores the exact receipt stream and disallows duplicate submission',async t=>{
  const a=await createSpatialWaterExchange1D(spec);
  t.after(()=>a.dispose());
  for(let i=0;i<30;i++)await a.step(i,i===0?1.25:0);
  const halfway=a.checkpoint();
  const b=await createSpatialWaterExchange1D({...spec,snapshot:structuredClone(halfway)});
  t.after(()=>b.dispose());
  deepEqual(b.checkpoint(),halfway);
  for(let i=30;i<60;i++){
    const impulse=i===30?-.375:i%7===0?.025:0;
    deepEqual(await b.step(i,impulse),await a.step(i,impulse));
    const accepted=b.checkpoint();
    await rejects(b.step(i,impulse),/stale or invalid/);
    deepEqual(b.checkpoint(),accepted);
  }
  deepEqual(a.checkpoint(),b.checkpoint());
  await rejects(createSpatialWaterExchange1D({...spec,density:999,snapshot:halfway}),/checkpoint/);
  await rejects(createSpatialWaterExchange1D({...spec,snapshot:{...halfway,tick:29}}),/checkpoint/);
});

test('stale, dry, unsafe, concurrent and over-budget steps do not partially publish',async t=>{
  const dryDepth=[...spec.depth];dryDepth[40]=0;
  const dry=await createSpatialWaterExchange1D({...spec,depth:dryDepth});
  const nominal=await createSpatialWaterExchange1D(spec);
  const stiff=await createSpatialWaterExchange1D({...spec,cellWidth:.001,depth:Array(81).fill(1000)});
  t.after(()=>{dry.dispose();nominal.dispose();stiff.dispose();});
  for(const [model,tick,impulse,pattern] of [[dry,0,1,/requires a wet cell/],[dry,0,0,/requires a wet cell/],
    [nominal,1,1,/stale or invalid/],[nominal,0,1e5,/impulse bounds/],
    [nominal,0,1000,/predicted body speed/],[stiff,0,1,/substep budget/]]){
    const before=model.checkpoint();
    await rejects(model.step(tick,impulse),pattern);
    deepEqual(model.checkpoint(),before);
  }
  const dryStep=await dry.step(0);
  equal(dryStep.tick,1);
  ok(!Object.hasOwn(dryStep.world,'wrenches'));
  const before=nominal.checkpoint(),pending=nominal.step(0,1.25);
  deepEqual(nominal.checkpoint(),before);
  await rejects(nominal.step(0,1.25),/awaiting prior step/);
  await pending;
  equal(nominal.state().tick,1);
});

test('fault injection after speculative World mutation still preserves both live states',async t=>{
  const original=await createSpatialWaterExchange1D(spec);
  t.after(()=>original.dispose());
  const paired=original.checkpoint();
  const source=JSON.parse(paired.world.source);
  source.simulation.gravity=[0,-9.81,0];
  const gravity=await createWorld(source,{journalLimit:0});
  t.after(()=>gravity.dispose());
  // Intentionally bypass the trusted-checkpoint contract only to inject an
  // unexpected vertical force into staging. At tick 0 the body itself matches.
  const fault=await createSpatialWaterExchange1D({...spec,snapshot:{...paired,world:{
    ...gravity.checkpoint(),source:paired.world.source,
  }}});
  t.after(()=>fault.dispose());
  const before=fault.checkpoint();
  await rejects(fault.step(0,1.25),/isolated horizontal body/);
  deepEqual(fault.checkpoint(),before);
});

test('the water cell wraps periodically while the actual body coordinate stays unwrapped',async t=>{
  const model=await createSpatialWaterExchange1D({...spec,cellWidth:.1,depth:[1,1,1]});
  t.after(()=>model.dispose());
  for(let i=0;i<6;i++)await model.step(i);
  const x=model.state().bodyPosition;
  ok(x>.15&&x<.25);
  const receipt=await model.step(6,-.125);
  equal(receipt.cell,0);
  equal(receipt.measuredBodyImpulse,.125);
  ok(model.state().bodyPosition>x);
});

test('nonuniform moving source preserves integrated volume and momentum within float limits',async t=>{
  const n=37,dx=.19,density=997;
  const model=await createSpatialWaterExchange1D({
    cellWidth:dx,density,bodyMass:2.37,initialBodyVelocity:2.1,
    depth:Array.from({length:n},(_,i)=>.79+.1*Math.cos(i*2*Math.PI/n)),
    discharge:Array.from({length:n},(_,i)=>.031*Math.sin(i*2*Math.PI/n)),
  });
  t.after(()=>model.dispose());
  const initial=model.state(),volume=integrate(initial.water.depth,dx);
  const total=s=>s.bodyMass*s.bodyVelocity+density*integrate(s.water.discharge,dx);
  const initialMomentum=total(initial),cells=new Set();
  for(let i=0;i<36;i++){
    const impulse=i%3===0?undefined:i%2===0?.0473:-.02871;
    const receipt=await model.step(i,impulse),state=model.state();
    if(impulse!==undefined)cells.add(receipt.cell);
    near(integrate(state.water.depth,dx),volume,3e-13);
    near(total(state),initialMomentum,4e-5);
    near(receipt.measuredBodyImpulse,receipt.bodyImpulse,4e-6);
  }
  ok(cells.size>=6,'the moving body must exchange with multiple wet cells');
});
