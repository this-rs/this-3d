import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

const density=1000,g=9.81;
const near=(actual,expected,tol)=>{
  ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected} (±${tol})`);
};
const totalEnergy=d=>d.kineticEnergy+d.potentialEnergy;

test('committed hydrostatic load is the independent integral of depth on a resting bed',()=>{
  const base={cellWidth:2,gravity:g,boundary:'reflecting',bedElevation:[0,1.25,1.5],depth:[2,.75,.5]};
  const model=createShallowWater1D({...base,bedMotion:{offsets:[0,.01,0],duration:4,hydrostaticDensity:density}});
  const report=model.bedHydrostatics();
  equal(report.time,0);
  near(report.totalDownwardLoad,density*g*2*(2+.75+.5),1e-10);
  near(report.actuatedDownwardLoad,density*g*2*.75,1e-10);
  const energy=base.depth.reduce((sum,h,i)=>sum+density*g*2*h*(base.bedElevation[i]+h/2),0);
  near(report.potentialEnergy,energy,1e-10);
  equal(report.kineticEnergy,0);equal(report.workOnWater,0);equal(report.energyResidual,0);
  equal(createShallowWater1D(base).bedHydrostatics(),undefined);
});

test('uniform upward, downward and null translations have exact analytic hydrostatic work',()=>{
  const n=32,dx=.5,h=.4;
  for(const stroke of [.01,-.01,0]){
    const depth=Array(n).fill(h),offsets=Array(n).fill(stroke);
    const model=createShallowWater1D({cellWidth:dx,gravity:g,boundary:'reflecting',depth,bedElevation:Array(n).fill(.25),
      bedMotion:{offsets,duration:1.13,hydrostaticDensity:density}});
    const start=model.bedHydrostatics();
    for(let i=0;i<32;i++)model.advance(.125); // Includes a CFL step crossing the ramp end.
    const {workOnWater,totalDownwardLoad,actuatedDownwardLoad,energyResidual,kineticEnergy}=model.bedHydrostatics();
    const load=density*g*n*dx*h;
    near(totalDownwardLoad,load,1e-9);
    near(actuatedDownwardLoad,stroke===0?0:load,1e-9);
    near(workOnWater,load*stroke,1e-9);
    near(totalEnergy(model.bedHydrostatics())-totalEnergy(start),load*stroke,1e-9);
    near(energyResidual,0,1e-9);
    equal(kineticEnergy,0);
    deepEqual(model.state().depth,new Float64Array(depth));
    deepEqual(model.state().discharge,new Float64Array(n));
  }
});

test('work follows the actual before/after column heights and the clipped bed increment',()=>{
  const dx=.5,model=createShallowWater1D({cellWidth:dx,gravity:1,boundary:'reflecting',
    depth:[1,1,1,1,1],bedMotion:{offsets:[0,.08,.04,0,0],duration:.3,hydrostaticDensity:density}});
  let independent=0;
  for(let i=0;i<5;i++){
    const a=model.state(), b0=model.bedElevation();
    equal(model.advance(.125).substeps,1);
    const b=model.state(), b1=model.bedElevation();
    for(let j=0;j<a.depth.length;j++){
      independent += density*dx*(a.depth[j]+b.depth[j])/2*(b1[j]-b0[j]);
    }
    near(model.bedHydrostatics().workOnWater,independent,1e-12);
  }
  ok(model.bedHydrostatics().actuatedDownwardLoad<1000);
  ok(Math.abs(model.bedHydrostatics().workOnWater-60)>1e-4,'the load must respond to depth, not use a fixed initial pressure');
});

test('localized actuator exchanges signed work and checkpoint restores the independent energy ledger',()=>{
  const n=512,dx=64/n,H=4/g;
  for(const a of [.01,-.01,0]){
    const depth=Array(n).fill(H), offsets=depth.map((_,i)=>Math.abs(-32+(i+.5)*dx)<4?a:0);
    const options={cellWidth:dx,depth,boundary:'reflecting',bedMotion:{offsets,duration:4,hydrostaticDensity:density}};
    const model=createShallowWater1D(options);
    const initial=model.bedHydrostatics();
    for(let i=0;i<120;i++)model.advance(1/60);
    const snapshot=model.checkpoint(),restored=createShallowWater1D({...options,snapshot});
    deepEqual(restored.bedHydrostatics(),model.bedHydrostatics());
    for(let i=120;i<900;i++){
      deepEqual(restored.advance(1/60),model.advance(1/60));
    }
    const report=model.bedHydrostatics();
    deepEqual(restored.bedHydrostatics(),report);
    deepEqual(restored.checkpoint(),model.checkpoint());
    near(report.totalDownwardLoad,256_000,1e-6);
    near(report.energyResidual,totalEnergy(report)-totalEnergy(initial)-report.workOnWater,1e-10);
    if(a===0){
      equal(report.workOnWater,0);equal(report.kineticEnergy,0);equal(report.energyResidual,0);
    }else{
      ok(report.workOnWater*a>0&&report.kineticEnergy>1);
      ok(Math.abs(report.workOnWater)<322&&Math.abs(report.workOnWater)>317);
      ok(Math.abs(report.energyResidual)>1e-2&&Math.abs(report.energyResidual)<.5);
    }
    console.log('localized bed load/work fixture:',{stroke:a, ...report});
  }
});

test('invalid diagnostic configuration, budget rejection and invalid checkpoint do not publish work',()=>{
  const start={cellWidth:.001,depth:[1,1,1],boundary:'reflecting',
    bedMotion:{offsets:[0,.01,0],duration:4,hydrostaticDensity:density}};
  for(const hydrostaticDensity of [0,null,Infinity,25001]){
    throws(()=>createShallowWater1D({...start,bedMotion:{...start.bedMotion,hydrostaticDensity}}),/hydrostaticDensity/);
  }
  const model=createShallowWater1D(start);
  model.advance(.01);
  const before=model.checkpoint(),report=model.bedHydrostatics();
  throws(()=>model.advance(1),/substep budget/);
  deepEqual(model.checkpoint(),before);
  deepEqual(model.bedHydrostatics(),report);
  throws(()=>createShallowWater1D({...start,snapshot:{...before,bedHydrostatics:undefined}}),/ledger/);
  throws(()=>createShallowWater1D({...start,snapshot:{...before,bedHydrostatics:{
    ...before.bedHydrostatics,workOnWater:NaN,
  }}}),/ledger/);
  throws(()=>createShallowWater1D({...start,bedMotion:{...start.bedMotion,hydrostaticDensity:900},
    snapshot:before}),/checkpoint/);
});

test('the diagnostic neither changes flow nor accumulates work once the prescribed bed stops',()=>{
  const base={cellWidth:1,depth:[1,1,1,1,1],boundary:'reflecting',bedMotion:{offsets:[0,0,.03,0,0],duration:.3}};
  const plain=createShallowWater1D(base), tracked=createShallowWater1D({...base,
    bedMotion:{...base.bedMotion,hydrostaticDensity:density}});
  let afterRamp;
  for(let i=0;i<20;i++){
    deepEqual(tracked.advance(.125),plain.advance(.125));
    deepEqual(tracked.state(),plain.state());
    deepEqual(tracked.bedElevation(),plain.bedElevation());
    if(i===2)afterRamp=tracked.bedHydrostatics().workOnWater;
    else if(i>2)equal(tracked.bedHydrostatics().workOnWater,afterRamp);
  }
  ok(afterRamp>0);
});
