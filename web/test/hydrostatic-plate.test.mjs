import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createHydrostaticPlate1D} from '@this-rs/3d/hydrostatic-plate';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';
import {MOTION_STEP as dt} from '@this-rs/3d/motion';

const cellWidth=.25,gravity=9.81,density=1000,h=.6,mass=50,cell=20;
const waterLoad=density*gravity*cellWidth*h, weight=mass*gravity;
const equilibrium=waterLoad+weight;
const spec={cellWidth,gravity,density,depth:Array(41).fill(h),plate:{
  cell,mass,preload:equilibrium,stiffness:8000,damping:500,
}};
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected} (±${tol})`);
const waterVolume=(depth)=>depth.reduce((sum,value)=>sum+value,0)*cellWidth;
const setup=(t,options)=>{
  const panel=createHydrostaticPlate1D(options);
  t.after(()=>panel.dispose());
  return panel;
};

test('preloaded uniform plate stays immobile and exactly matches base reflecting water over a second',t=>{
  const panel=setup(t,spec);
  const control=createShallowWater1D({cellWidth,gravity,depth:spec.depth,boundary:'reflecting'});
  for(let i=0;i<60;i++){
    const receipt=panel.step(i);
    control.advance(dt);
    equal(receipt.tick,i+1);
    equal(receipt.time,(i+1)*dt);
    equal(receipt.downwardWaterLoad,waterLoad);
    equal(receipt.upwardSupportForce,equilibrium);
    equal(receipt.weight,weight);
    equal(receipt.netUpwardForce,0);
    equal(receipt.displacement,0);
    equal(receipt.velocity,0);
    equal(receipt.stroke,0);
    equal(receipt.waterStepWork,0);
    deepEqual(panel.state().water,{depth:control.state().depth,discharge:control.state().discharge});
  }
  equal(panel.state().waterWork,0);
  deepEqual(panel.state().bedElevation,new Float64Array(41));
});

test('both preload signs match independent one-tick mechanics, conservative depth exchange and signed bed work',t=>{
  for(const externalDelta of [+150,-150]){
    const panel=setup(t,{...spec,plate:{...spec.plate,preload:equilibrium+externalDelta}});
    const velocity=dt*externalDelta/mass, displacement=dt*velocity;
    const receipt=panel.step(0), after=panel.state();
    near(receipt.velocity,velocity,1e-14);
    near(receipt.displacement,displacement,1e-14);
    near(after.bedElevation[cell],displacement,1e-14);
    equal(after.bedElevation[cell-1],0);
    equal(after.bedElevation[cell+1],0);
    equal(receipt.substeps,1);
    // Initial h and q are uniform and at rest. The midpoint bed step is
    // stroke/2. LLF sends ±sqrt(g*h)*stroke/4 through the two plate faces.
    const delta=dt/cellWidth*Math.sqrt(gravity*h)*displacement/2;
    near(after.water.depth[cell],h-delta,1e-13);
    near(after.water.depth[cell-1],h+delta/2,1e-13);
    near(after.water.depth[cell+1],h+delta/2,1e-13);
    equal(after.water.depth[cell+2],h);
    near(waterVolume(after.water.depth),waterVolume(spec.depth),1e-12);
    const midpointLoad=density*gravity*cellWidth*(h-delta/2);
    near(receipt.waterStepWork,midpointLoad*displacement,1e-12);
    equal(Math.sign(receipt.waterStepWork),Math.sign(externalDelta));
    const next=panel.step(1);
    near(next.downwardWaterLoad,density*gravity*cellWidth*after.water.depth[cell],1e-10);
    near(next.upwardSupportForce,equilibrium+externalDelta-spec.plate.stiffness*displacement-spec.plate.damping*velocity,1e-12);
  }
});

test('nonzero datum, nonzero work and water waves resume exactly on the same accepted tick clock',t=>{
  const bedElevation=Array(41).fill(.25);
  bedElevation[2]=.35;
  const depth=bedElevation.map(z=>.85-z);
  const options={...spec,depth,bedElevation,plate:{...spec.plate,preload:equilibrium+20}};
  const a=setup(t,options), initialVolume=waterVolume(depth);
  for(let tick=0;tick<27;tick++)a.step(tick);
  const saved=a.checkpoint();
  ok(saved.waterWork>0);
  const decoded=JSON.parse(JSON.stringify({...saved,water:{
    depth:Array.from(saved.water.depth),discharge:Array.from(saved.water.discharge),
  }}));
  decoded.water.depth=Float64Array.from(decoded.water.depth);
  decoded.water.discharge=Float64Array.from(decoded.water.discharge);
  const b=setup(t,{...options,snapshot:decoded});
  deepEqual(b.checkpoint(),saved);
  for(let tick=27;tick<90;tick++){
    deepEqual(b.step(tick),a.step(tick));
    const state=a.state();
    equal(state.time,state.tick*dt);
    near(waterVolume(state.water.depth),initialVolume,3e-12);
    near(state.bedElevation[cell],.25+state.displacement,1e-13);
    equal(state.bedElevation[2],.35);
  }
  deepEqual(b.checkpoint(),a.checkpoint());
  const detached=a.state();
  detached.water.depth.fill(0);
  detached.bedElevation.fill(0);
  ok(a.state().water.depth.every(h=>h>0));
  equal(a.state().bedElevation[2],.35);
});

test('unsafe stroke and stale tick do not publish; producer and config fail before touching saved water',t=>{
  const unsafe=setup(t,{...spec,plate:{...spec.plate,preload:equilibrium+10_000}});
  const before=unsafe.checkpoint();
  throws(()=>unsafe.step(0),/vertical speed or stroke/);
  deepEqual(unsafe.checkpoint(),before);
  const nearEnd={...spec,plate:{...spec.plate,initialDisplacement:.999,restDisplacement:.999,initialVelocity:.2}};
  const stop=setup(t,nearEnd);
  const start=stop.checkpoint();
  throws(()=>stop.step(0),/vertical speed or stroke/);
  deepEqual(stop.checkpoint(),start);
  // The plate itself is exactly balanced, so the failing part is the
  // speculative water solve (very narrow, deep reach exhausts its CFL budget).
  const stiffWater=setup(t,{cellWidth:.01,gravity:100,density:1,depth:[1e4,1e4,1e4],
    plate:{cell:1,mass:50,preload:15_000,stiffness:0,damping:0}});
  const stagedBefore=stiffWater.checkpoint();
  throws(()=>stiffWater.step(0),/CFL substep budget/);
  deepEqual(stiffWater.checkpoint(),stagedBefore);
  const panel=setup(t,spec);
  panel.step(0);
  const saved=panel.checkpoint();
  throws(()=>panel.step(0),/tick/);
  throws(()=>panel.step(2),/tick/);
  deepEqual(panel.checkpoint(),saved);
  for(const header of [{producer:undefined},{producer:'foreign'},{config:'other'},{format:'future'}]){
    throws(()=>createHydrostaticPlate1D({...spec,snapshot:{...saved,...header,
      get water(){throw new Error('incompatible water was accessed');}}}),/checkpoint producer or configuration/);
  }
  throws(()=>createHydrostaticPlate1D({...spec,snapshot:saved,plate:{...spec.plate,mass:51}}),/checkpoint/);
  throws(()=>createHydrostaticPlate1D({...spec,plate:{...spec.plate,mass:.1}}),/support rate/);
  throws(()=>createHydrostaticPlate1D({...spec,depth:[0,...Array(40).fill(.6)]}),/depth/);
  panel.dispose();
  throws(()=>panel.state(),/disposed/);
});
