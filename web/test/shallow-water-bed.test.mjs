import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

test('validates owned bed samples and routes constant beds through the flat solver',()=>{
  const base={cellWidth:.08,depth:[1.2,.95,1.3,1.4,.9],discharge:[.1,-.03,.3,-.4,0]};
  for(const bedElevation of [null,[0],[0,0,,0,0],[0,0,Infinity,0,0],[0,0,10001,0,0]]){
    throws(()=>createShallowWater1D({...base,bedElevation}),/Invalid shallow-water bed/);
  }
  for(const boundary of ['periodic','reflecting']){
    const flat=createShallowWater1D({...base,boundary});
    const constant=createShallowWater1D({...base,boundary,bedElevation:new Float64Array(5).fill(-10000)});
    for(let i=0;i<100;i++){
      deepEqual(flat.advance(.015),constant.advance(.015));
      deepEqual(flat.state(),constant.state());
    }
  }
});

test('upward and downward bed changes preserve a resting free surface and dry shoreline',()=>{
  const profile=Array.from({length:128},(_,i)=>.35+1.1*(Math.sin(i*.057)**2)-.17*Math.cos(i*.41));
  for(const boundary of ['periodic','reflecting'])for(const level of [1,2]){
    const depth=profile.map(z=>Math.max(0,level-z));
    const dry=depth.filter(h=>h===0).length;
    if(level===1)ok(dry>0&&dry<depth.length);
    else equal(dry,0);
    const bedElevation=Float64Array.from(profile);
    const world=createShallowWater1D({cellWidth:.08,depth,bedElevation,boundary,allowDry:level===1});
    bedElevation.fill(0); // Solver owns a copy.
    for(let i=0;i<600;i++)world.advance(.01);
    const state=world.state();
    const depthError=Math.max(...state.depth.map((h,i)=>Math.abs(h-depth[i])));
    const dischargeError=Math.max(...state.discharge.map(Math.abs));
    ok(depthError<1e-13&&dischargeError<1e-13,JSON.stringify({depthError,dischargeError}));
    for(let i=0;i<depth.length;i++)if(depth[i]===0){
      equal(state.depth[i],0);
      equal(state.discharge[i],0);
    }
    console.log('Resting lake max error by boundary/level:',{boundary,level,dry,depthError,dischargeError});
  }
});

test('a nonlevel surface gives the expected independent one-step mass and pressure flux',()=>{
  // At the step, reconstructed h=(1/2,1), q=(0,0), g=1. The face mass
  // flux is -1/4; its momentum is 5/16 plus 3/8 on the left side only.
  const world=createShallowWater1D({cellWidth:1,gravity:1,boundary:'reflecting',
    depth:[1,1,1],bedElevation:[0,.5,.5]});
  deepEqual(world.advance(.125),{time:.125,substeps:1});
  deepEqual(world.state(),{
    time:.125,depth:new Float64Array([1.03125,.96875,1]),
    discharge:new Float64Array([-.0234375,-.0234375,0]),
  });
});

test('water can overtop a bed step and advance onto an initially dry higher bed',()=>{
  const n=120,dx=.05;
  const bedElevation=Array.from({length:n},(_,i)=>i<n/2?0:.25);
  const depth=bedElevation.map((_,i)=>i<n/2?.55:0);
  const world=createShallowWater1D({cellWidth:dx,bedElevation,depth,boundary:'reflecting',allowDry:true});
  for(let i=0;i<80;i++){
    world.advance(.01);
    const {depth:h,discharge:q}=world.state();
    ok(h.every((v,j)=>v>=0&&(v!==0||q[j]===0)));
    ok(Math.abs(h.reduce((a,b)=>a+b*dx,0)-1.65)<1e-12);
  }
  const {depth:h,discharge:q}=world.state();
  ok(q[60]>.1&&h[60]>.15);
  ok(h[85]>.001&&h[119]<1e-6);
});
