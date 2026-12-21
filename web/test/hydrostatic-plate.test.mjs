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

const basin=8, width=1.3, uniformLoad=7651.8, mWide=1200, spring=20_000, damper=5500;
const phases=[[3.17,4.47],[3.295,4.595]];
const sharpSlope=density*gravity*(width*width/basin-width);
const coarseAndFine=[-9303.3135,-9887.9895,-10174.4415,-10403.9955];
function oracleWeights(n,[start,end]){
  const dx=basin/n;
  // Independent clipped edge-distance construction; also handles an interval
  // entirely within one cell using the total interval width bound.
  return Array.from({length:n},(_,i)=>Math.max(0,Math.min(1,
    (end-i*dx)/dx,((i+1)*dx-start)/dx,(end-start)/dx)));
}
function lake(n,interval,z=0,preload=uniformLoad+mWide*gravity){
  const fractions=oracleWeights(n,interval);
  return {cellWidth:basin/n,gravity,density,
    depth:fractions.map(fraction=>h+(width/basin-fraction)*z),
    plate:{interval,mass:mWide,preload,stiffness:spring,damping:damper,initialDisplacement:z,restDisplacement:z}};
}

test('physical width gives 7651.8 N at either N=16 phase instead of counting whole touched cells',t=>{
  for(const [index,interval] of phases.entries()){
    const n=16, dx=basin/n, panel=setup(t,lake(n,interval));
    const legacyWrongLoad=oracleWeights(n,interval).filter(value=>value>0).length*density*gravity*dx*h;
    near(legacyWrongLoad,[8829,11772][index],1e-8);
    near(panel.step(0).downwardWaterLoad,uniformLoad,1e-8);
    const z=.01, displaced=setup(t,lake(n,interval,z));
    const profile=displaced.state().bedElevation;
    near(waterVolumeFor(profile,dx),width*z,1e-14);
    profile.forEach((value,i)=>near(value,z*oracleWeights(n,interval)[i],1e-15));
  }
});

const waterVolumeFor=(values,dx)=>values.reduce((sum,value)=>sum+value,0)*dx;
test('held lake force matches exact raster slope; aligned control attains the sharp limit',t=>{
  const z=.01;
  for(const [index,n] of [16,32,64,128].entries()){
    const dx=basin/n, intervals=index===0?[...phases,[3,4.5]]:[phases[0]];
    for(const interval of intervals){
      const fractions=oracleWeights(n,interval);
      const physicalWidth=interval[1]-interval[0];
      const slope=density*gravity*(physicalWidth**2/basin-dx*fractions.reduce((sum,f)=>sum+f*f,0));
      const sharp=density*gravity*(physicalWidth**2/basin-physicalWidth);
      ok(slope>=sharp-1e-9&&slope-sharp<=density*gravity*dx/2+1e-9,'fractional-edge bound');
      const forces=[];
      for(const pose of [-z,z]){
        const preload=mWide*gravity+density*gravity*physicalWidth*h+slope*pose;
        const options=lake(n,interval,pose,preload);
        options.depth=fractions.map(f=>h+(physicalWidth/basin-f)*pose);
        const panel=setup(t,options), initial=panel.state();
        const receipt=panel.step(0);
        forces.push(receipt.downwardWaterLoad);
        near(receipt.netUpwardForce,0,1e-8);
        for(let tick=1;tick<10;tick++)panel.step(tick);
        near(panel.state().displacement,pose,1e-13);
        near(panel.state().velocity,0,1e-12);
        near(panel.state().waterWork,0,1e-9);
        for(let i=0;i<n;i++){
          near(panel.state().water.depth[i],initial.water.depth[i],1e-13);
          near(panel.state().water.discharge[i],0,1e-13);
        }
      }
      const measured=(forces[1]-forces[0])/(2*z);
      near(measured,slope,2e-7);
      if(interval===phases[0])near(measured,coarseAndFine[index],2e-7);
      else if(interval===phases[1])near(measured,-8739.2385,2e-7);
      else near(measured,sharp,2e-7);
    }
  }
  near(sharpSlope,-10680.6375,2e-8);
});

test('release generates signed work and remote waves without volume drift, with exact restored receipts',t=>{
  for(const n of [16,64]){
    for(const [index,interval] of phases.entries()){
      const dx=basin/n, fractions=oracleWeights(n,interval);
      const delta=index===0?40:-40, options=lake(n,interval,0,uniformLoad+mWide*gravity+delta);
      const released=setup(t,options);
      let restored,wave=0,feedback=0;
      for(let tick=0;tick<120;tick++){
        const receipt=released.step(tick), current=released.state();
        if(tick===0){
          near(receipt.velocity,delta*dt/mWide,1e-13);
          near(receipt.stroke,delta*dt**2/mWide,1e-13);
          equal(Math.sign(receipt.waterStepWork),Math.sign(delta));
          const endForce=density*gravity*dx*fractions.reduce((sum,f,i)=>sum+f*current.water.depth[i],0);
          equal(receipt.substeps,1);
          near(receipt.waterStepWork,receipt.stroke*(uniformLoad+endForce)/2,1e-11);
        }
        if(restored)deepEqual(restored.step(tick),receipt);
        if(tick===38)restored=setup(t,{...options,snapshot:structuredClone(released.checkpoint())});
        wave=Math.max(wave,...Array.from(current.water.discharge,(q,i)=>fractions[i]===0&&!fractions[i-1]&&!fractions[i+1]?Math.abs(q):0));
        feedback=Math.max(feedback,Math.abs(receipt.downwardWaterLoad-uniformLoad));
        near(waterVolumeFor(current.water.depth,dx),basin*h,1e-12);
        near(waterVolumeFor(current.bedElevation,dx),width*current.displacement,1e-12);
      }
      ok(wave>1e-5,'release propagates a wave outside the plate');
      ok(feedback>.1,'water pressure reacting on the plate changed');
      equal(Math.sign(released.state().displacement),Math.sign(delta));
      equal(Math.sign(released.state().waterWork),Math.sign(delta));
      deepEqual(restored.checkpoint(),released.checkpoint());
    }
  }
});

test('cell spelling and exactly aligned interval are identical in state and receipts but bind different sources',t=>{
  const one=setup(t,{...spec,plate:{...spec.plate,preload:equilibrium+10}});
  const {cell:legacyCell,...rest}=spec.plate;
  const interval=[legacyCell*cellWidth,(legacyCell+1)*cellWidth];
  const options={...spec,plate:{...rest,preload:equilibrium+10,interval}};
  const two=setup(t,options);
  for(let tick=0;tick<45;tick++){
    deepEqual(one.step(tick),two.step(tick));
    deepEqual(one.state(),two.state());
  }
  throws(()=>createHydrostaticPlate1D({...options,snapshot:one.checkpoint()}),/checkpoint/);
  const wrongPhase={...options,plate:{...options.plate,interval:[interval[0]+.01,interval[1]+.01]}};
  throws(()=>createHydrostaticPlate1D({...wrongPhase,snapshot:two.checkpoint()}),/checkpoint/);
  for(const invalid of [{...options.plate,cell:legacyCell},{...rest},{...rest,interval:[1,1]},
    {...rest,interval:[-1,2]},{...rest,interval:[1,100]},{...rest,interval:[0,Infinity]},
    {...rest,interval:[1,,]},{...rest,interval:new Float64Array(interval)}]){
    throws(()=>createHydrostaticPlate1D({...spec,plate:invalid}),/hydrostatic plate/);
  }
  const short=setup(t,{...spec,plate:{...rest,interval:[5.05,5.15]}});
  near(short.step(0).downwardWaterLoad,density*gravity*.1*h,1e-9);
});

test('a late water refusal publishes nothing of a plate that was already moving',t=>{
  // The balanced plate of the witness above predicts the velocity it already has, so a plate published before
  // the water has accepted would go unseen. This one is 50 N out of balance: its prediction is a new velocity,
  // within stroke and speed, and it is the water stage that refuses (the deep narrow reach cannot take the stroke).
  const moving=setup(t,{cellWidth:.01,gravity:100,density:1,depth:[1e4,1e4,1e4],
    plate:{cell:1,mass:50,preload:15_050,stiffness:0,damping:0}});
  const before=moving.checkpoint();
  throws(()=>moving.step(0),/Invalid shallow-water state bounds/);
  deepEqual(moving.checkpoint(),before);
  deepEqual(moving.state().velocity,0);
  throws(()=>moving.step(0),/Invalid shallow-water state bounds/);
  deepEqual(moving.checkpoint(),before);
});
