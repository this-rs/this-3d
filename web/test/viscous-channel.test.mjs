import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {createViscousChannel1D} from '@this-rs/3d/viscous-channel';

test('one known diffusion step has the correct forcing and stationary walls',()=>{
  const initialVelocity=new Float64Array([0,1,-1,0,0]);
  const channel=createViscousChannel1D({gap:1,kinematicViscosity:.5,intervals:4,acceleration:2,initialVelocity});
  initialVelocity.fill(99);
  channel.state().velocity.fill(100);
  equal(channel.state().spacing,.25);
  deepEqual(channel.advance(.03125),{time:.03125,substeps:1});
  deepEqual(channel.state().velocity,new Float64Array([0,.3125,-.1875,-.1875,0]));
});

test('rejects invalid units and profiles; failed steps never publish velocity or clock',()=>{
  const base={gap:1,kinematicViscosity:.5,intervals:4};
  for(const invalid of [{gap:0},{kinematicViscosity:0},{intervals:1},{intervals:2.5},{acceleration:Infinity},
    {initialVelocity:[1,0,0,0,0]},{initialVelocity:[0,0,0,0,1]},
    {initialVelocity:[0,0,0,0]},{initialVelocity:[0,0,,0,0]},{initialVelocity:[0,0,null,0,0]}]){
    throws(()=>createViscousChannel1D({...base,...invalid}),/Invalid viscous-channel/);
  }
  const channel=createViscousChannel1D({...base,acceleration:2});
  channel.advance(.125);
  const before=channel.state();
  throws(()=>channel.advance(60),/diffusion substep budget/);
  throws(()=>channel.advance(NaN),/duration/);
  deepEqual(channel.state(),before);

  const high=createViscousChannel1D({gap:1000,kinematicViscosity:1e-9,intervals:4,
    acceleration:1000,initialVelocity:[0,999000,999000,999000,0]});
  const highBefore=high.state();
  throws(()=>high.advance(2),/computed velocity bounds/);
  deepEqual(high.state(),highBefore);
});

test('a rest-state startup approaches the independently known plane Poiseuille profile',()=>{
  const gap=1,kinematicViscosity=.2,acceleration=.8,intervals=32;
  const channel=createViscousChannel1D({gap,kinematicViscosity,acceleration,intervals});
  for(let i=0;i<80;i++){
    const receipt=channel.advance(.1);
    ok(receipt.substeps>1);
    const {velocity:u}=channel.state();
    equal(u[0],0);equal(u[intervals],0);
    ok(u.every(v=>v>=0&&v<=.5));
  }
  const {velocity,spacing,time}=channel.state();
  ok(Math.abs(time-8)<2e-14);
  const maxError=Math.max(...velocity.map((u,i)=>{
    const y=i*spacing;
    return Math.abs(u-acceleration*y*(gap-y)/(2*kinematicViscosity));
  }));
  const volumeFluxPerWidth=spacing*velocity.reduce((a,b)=>a+b,0); // wall nodes are zero
  const exactFlux=acceleration*gap**3/(12*kinematicViscosity);
  ok(maxError<1e-7&&velocity[16]>.499999);
  ok(Math.abs(volumeFluxPerWidth-exactFlux)<.00034);
  console.log('Poiseuille max speed error (m/s) and integrated flux per width (m²/s):',{maxError,volumeFluxPerWidth});
});

test('a two-mode Fourier transient converges under squared-time refinement',()=>{
  const gap=.8,kinematicViscosity=.08,end=.4;
  function error(intervals){
    const sine=(i,k)=>i===intervals?0:Math.sin(k*Math.PI*i/intervals);
    const initialVelocity=Array.from({length:intervals+1},(_,i)=>sine(i,1)+.3*sine(i,3));
    const channel=createViscousChannel1D({gap,kinematicViscosity,intervals,initialVelocity});
    const calls=20*(intervals/12)**2;
    for(let i=0;i<calls;i++)equal(channel.advance(end/calls).substeps,1);
    const exact=(i,k)=>sine(i,k)*Math.exp(-kinematicViscosity*(k*Math.PI/gap)**2*end);
    const {velocity,time}=channel.state();
    ok(Math.abs(time-end)<1e-14);
    return Math.max(...velocity.map((u,i)=>Math.abs(u-exact(i,1)-.3*exact(i,3))));
  }
  const coarse=error(12),medium=error(24),fine=error(48);
  ok(medium<.28*coarse&&fine<.28*medium&&fine<.00014,JSON.stringify({coarse,medium,fine}));
  console.log('Fourier transient max speed errors (m/s):',{coarse,medium,fine});
});
