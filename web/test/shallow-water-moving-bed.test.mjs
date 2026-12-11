import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

const g=9.81,H=4/g,dt=1/60;
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected}`);
function fixture(n,stroke=.01){
  const cellWidth=64/n,depth=Array(n).fill(H);
  const offsets=depth.map((_,i)=>Math.abs(-32+(i+.5)*cellWidth)<4?stroke:0);
  return {cellWidth,gravity:g,boundary:'reflecting',depth,bedMotion:{offsets,duration:4}};
}
// For c=2 m/s, one characteristic traverses the 8 m plate in 4 s.
// The linear free-surface pulse is half the ramp rate times the overlap
// of the forcing window with that characteristic's traversal window.
function linearGauge(x,t,A){
  const overlap=Math.max(0,Math.min(4,t-(x-4)/2)-Math.max(0,t-(x+4)/2));
  return A/8*overlap;
}
function integrate(values,dx){return values.reduce((a,b)=>a+dx*b,0);}
function simulate(n,A){
  const config=fixture(n,A),channel=createShallowWater1D(config);
  const gauges=[10,18].map(x=>{
    const i=(x+32)/config.cellWidth-.5,left=Math.floor(i),fraction=i-left;
    return {x,left,fraction,peak:0,time:0,error:0,flux:0};
  });
  const sign=Math.sign(A)||1;
  let maxWaterError=0,maxSurfaceError=0,capacity=0;
  for(let tick=0;tick<900;tick++){
    channel.advance(dt);
    const {time,depth,discharge}=channel.state(),bed=channel.bedElevation();
    const water=integrate(depth,config.cellWidth);
    capacity=integrate(bed,config.cellWidth);
    const etaIntegral=depth.reduce((s,h,i)=>s+(h+bed[i]-H)*config.cellWidth,0);
    maxWaterError=Math.max(maxWaterError,Math.abs(water-64*H));
    maxSurfaceError=Math.max(maxSurfaceError,Math.abs(etaIntegral-capacity));
    for(const gauge of gauges){
      const blend=values=>values[gauge.left]*(1-gauge.fraction)+values[gauge.left+1]*gauge.fraction;
      const eta=blend(depth)+blend(bed)-H;
      if(sign*eta>sign*gauge.peak){gauge.peak=eta;gauge.time=time;}
      gauge.error+=dt*Math.abs(eta-linearGauge(gauge.x,time,A));
      gauge.flux+=dt*blend(discharge);
    }
    if(tick===119)near(capacity,4*A,1e-12); // Half the stroke, not water injected.
  }
  return {maxWaterError,maxSurfaceError,capacity,gauges,state:channel.state()};
}

test('closed channel rising plate preserves water and converges toward both independent gauge curves',()=>{
  const coarse=simulate(256,.01),fine=simulate(2048,.01);
  for(const sample of [coarse,fine]){
    near(sample.capacity,.08,1e-12);
    ok(sample.maxWaterError<2e-12&&sample.maxSurfaceError<1e-12);
  }
  for(const [i,t] of [7,11].entries()){
    const a=coarse.gauges[i],b=fine.gauges[i];
    ok(b.peak>a.peak&&b.peak>.0045&&b.peak<.0053);
    near(b.time,t,.2);
    ok(b.error<.44*a.error);
  }
  near(fine.gauges[1].time-fine.gauges[0].time,4,.12);
  near(fine.gauges[1].flux,.04,.0015);
  console.log('moving-bed 256→2048 gauges:',{
    coarse:coarse.gauges.map(({peak,time,error})=>({peak,time,error})),
    fine:fine.gauges.map(({peak,time,error,flux})=>({peak,time,error,flux})),
    maxWaterError:fine.maxWaterError,maxSurfaceError:fine.maxSurfaceError,
  });
});

test('zero stroke is quiescent; lowering reverses the wave and loses capacity, not water',()=>{
  const zero=simulate(256,0);
  equal(zero.capacity,0);
  deepEqual(zero.state.depth,new Float64Array(256).fill(H));
  deepEqual(zero.state.discharge,new Float64Array(256));
  ok(zero.gauges.every(gauge=>gauge.error===0));
  const down=simulate(1024,-.01);
  near(down.capacity,-.08,1e-12);
  ok(down.maxWaterError<2e-12&&down.maxSurfaceError<1e-12);
  near(down.gauges[0].peak,-.005,.00055);
  near(down.gauges[1].peak,-.005,.0007);
  near(down.gauges[1].time-down.gauges[0].time,4,.2);
  near(down.gauges[1].flux,-.04,.002);
});

test('mid-ramp restore preserves the exact clock, ramp geometry and continuation',()=>{
  const options=fixture(128),channel=createShallowWater1D(options);
  for(let i=0;i<120;i++)channel.advance(dt);
  const saved=channel.checkpoint();
  ok(saved.time!==2); // Repeated addition is not replaced by a rounded clock.
  const resumed=createShallowWater1D({...options,snapshot:structuredClone(saved)});
  deepEqual(resumed.checkpoint(),saved);
  const replaced=createShallowWater1D({...options,depth:Array(128).fill(H*2),snapshot:saved});
  deepEqual(replaced.checkpoint(),saved);
  deepEqual(resumed.bedElevation(),channel.bedElevation());
  for(let i=0;i<180;i++){
    deepEqual(resumed.advance(dt),channel.advance(dt));
    deepEqual(resumed.state(),channel.state());
    deepEqual(resumed.bedElevation(),channel.bedElevation());
  }
  deepEqual(resumed.checkpoint(),channel.checkpoint());
  // An opaque producer mismatch rejects even the same schedule and valid state.
  throws(()=>createShallowWater1D({...options,snapshot:{...saved,producer:'unknown'}}),/checkpoint/);
  throws(()=>createShallowWater1D({...fixture(128,-.01),snapshot:saved}),/checkpoint/);
});

test('bad geometry, mixed forcing and integration errors leave no partially moved bed',()=>{
  const input=fixture(64);
  for(const invalid of [{boundary:'periodic'},{allowDry:true},
    {bedMotion:{offsets:[0,0],duration:4}},
    {bedMotion:{offsets:Array(64).fill(1.1),duration:4}},
    {bedMotion:{offsets:Array(64).fill(.1),duration:.001}},
    {bedMotion:{...input.bedMotion,duration:NaN}},
    {bedElevation:Array(64).fill(1e4)}]){
    throws(()=>createShallowWater1D({...input,...invalid}),/bedMotion/);
  }
  const opts={cellWidth:.001,depth:[1,1,1],boundary:'reflecting',
    bedMotion:{offsets:[0,.01,0],duration:4}};
  const channel=createShallowWater1D(opts);
  channel.advance(.01);
  const before=channel.checkpoint(),bed=channel.bedElevation();
  throws(()=>channel.advance(.02,{atTime:before.time,density:1000,impulses:[{cell:0,impulse:1}]}),/cannot be combined/);
  throws(()=>channel.advance(1),/substep budget/);
  deepEqual(channel.checkpoint(),before);
  deepEqual(channel.bedElevation(),bed);
  const control=createShallowWater1D({...opts,snapshot:before});
  deepEqual(channel.advance(.01),control.advance(.01));
  deepEqual(channel.checkpoint(),control.checkpoint());
});

test('uniform bottom translation lifts the surface without generating horizontal flow',()=>{
  const depth=Array(32).fill(H), offsets=Array(32).fill(.01);
  const channel=createShallowWater1D({cellWidth:1,boundary:'reflecting',depth,bedMotion:{offsets,duration:4}});
  // End exactly inside the ramp. No lateral gradient or volume change.
  for(let i=0;i<8;i++)channel.advance(.25);
  deepEqual(channel.state().depth,new Float64Array(depth));
  deepEqual(channel.state().discharge,new Float64Array(32));
  deepEqual(channel.bedElevation(),new Float64Array(32).fill(.005));
  near(integrate(channel.bedElevation(),1),.16,1e-14);
});
