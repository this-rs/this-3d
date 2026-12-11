import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

const impulseAt=(atTime,cell,impulse,density=1000)=>({atTime,density,impulses:[{cell,impulse}]});
const integral=(array,dx)=>array.reduce((acc,x)=>acc+x*dx,0);
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected}`);

test('a known local impulse conserves volume and spreads through the two adjacent faces',()=>{
  const input={cellWidth:.5,gravity:1,depth:[1,1,1,1,1]};
  const channel=createShallowWater1D(input), control=createShallowWater1D(input);
  // Unit width: 250 Ns/(1000 kg/m³ * 0.5 m) = 0.5 m²/s added to q₂.
  // For dt=.125, the two affected mass fluxes equal 1/4; momentum
  // fluxes left→right are 1/2,1/4,1,1/2,1/2.
  deepEqual(channel.advance(.125,impulseAt(0,2,250)),{time:.125,substeps:1});
  deepEqual(channel.state(),{time:.125,depth:new Float64Array([1,.9375,1,1.0625,1]),
    discharge:new Float64Array([0,.0625,.3125,.125,0])});
  control.advance(.125);
  deepEqual(control.state().depth,new Float64Array(input.depth));
  deepEqual(control.state().discharge,new Float64Array(5));
  equal(integral(channel.state().depth,.5),2.5);
  equal(1000*integral(channel.state().discharge,.5),250);
});

test('separated signed impulses evolve spatially, with periodic net momentum equal to the source sum',()=>{
  const dx=.2,n=80,density=1000, input={cellWidth:dx,depth:Array(n).fill(1)};
  const channel=createShallowWater1D(input), control=createShallowWater1D(input);
  const applied={atTime:0,density,impulses:[{cell:24,impulse:160},{cell:54,impulse:-80}]};
  channel.advance(.01,applied);control.advance(.01);
  const started=channel.state();
  equal(started.discharge[34],0);
  equal(started.discharge[44],0);
  for(let i=1;i<60;i++){
    channel.advance(.01);control.advance(.01);
    const {depth,discharge}=channel.state();
    near(integral(depth,dx),16,1e-12);
    near(density*integral(discharge,dx),80,1e-9);
  }
  const {depth,discharge}=channel.state(),quiet=control.state();
  ok(discharge[34]>.04&&discharge[44]<-.02,'signed momentum must propagate to previously untouched cells');
  ok(depth.some((h,i)=>Math.abs(h-quiet.depth[i])>.01));
  deepEqual(quiet.discharge,new Float64Array(n));
});

test('wetness, admission, duplicate and stale failures leave the complete channel unchanged',()=>{
  const input={cellWidth:.5,depth:[1,0,1e-7,1],allowDry:true};
  const channel=createShallowWater1D(input);
  const before=channel.state();
  for(const payload of [
    null,impulseAt(1,0,250),impulseAt(0,1,250),impulseAt(0,2,250),
    impulseAt(0,-1,250),impulseAt(0,4,250),impulseAt(0,0,Infinity),
    impulseAt(0,0,250,0),impulseAt(0,0,1e6),
    {atTime:0,density:1000,impulses:[{cell:0,impulse:250},{cell:0,impulse:-250}]},
    {atTime:0,density:1000,impulses:[{cell:0,impulse:250},{cell:1,impulse:50}]},
  ]){
    throws(()=>channel.advance(.02,payload),/Invalid shallow-water/);
    deepEqual(channel.state(),before);
  }
  const accepted=impulseAt(0,0,250);
  channel.advance(.02,accepted);
  const committed=channel.state();
  throws(()=>channel.advance(.02,accepted),/impulse time/);
  deepEqual(channel.state(),committed);
});

test('a rejected CFL budget rolls back the impulse as well as partial transport',()=>{
  const input={cellWidth:.001,depth:[1,1,1]};
  const channel=createShallowWater1D(input), control=createShallowWater1D(input);
  const before=channel.state(), submitted=impulseAt(0,1,.1);
  throws(()=>channel.advance(1,submitted),/CFL substep budget/);
  deepEqual(channel.state(),before);
  deepEqual(channel.advance(.002,submitted),control.advance(.002,submitted));
  deepEqual(channel.state(),control.state());
});

test('reentrant host input cannot step the solver during batch admission',()=>{
  const channel=createShallowWater1D({cellWidth:1,depth:[1,1,1]});
  const before=channel.state();
  const source={atTime:0,density:1000,impulses:[{cell:0,get impulse(){
    channel.advance(.01);
    return 125;
  }}]};
  throws(()=>channel.advance(.02,source),/reentrant advance/);
  deepEqual(channel.state(),before);
  equal(channel.advance(.02,impulseAt(0,0,125)).time,.02);
});

test('batch admission reads the fixed indexed extent, not the iterator or appended entries',()=>{
  const input={cellWidth:.5,gravity:1,depth:[1,1,1,1,1]};
  const channel=createShallowWater1D(input), control=createShallowWater1D(input);
  const impulses=[{cell:2,get impulse(){
    impulses.push({cell:0,impulse:-999});
    return 250;
  }}];
  let iteratorCalls=0;
  impulses[Symbol.iterator]=function*(){
    iteratorCalls++;
    yield {cell:0,impulse:444};
  };
  channel.advance(.125,{atTime:0,density:1000,impulses});
  control.advance(.125,impulseAt(0,2,250));
  equal(iteratorCalls,0);
  equal(impulses.length,2);
  deepEqual(channel.state(),control.state());
});
