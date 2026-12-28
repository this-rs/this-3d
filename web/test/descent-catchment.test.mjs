import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {localCatchment} from '../examples/descent/catchment.js';
import {treadSurface} from '../examples/descent/tread.js';
import {elevation} from '../examples/descent/site.js';

test('the landing and shore share a height chart and a single runoff ledger',()=>{
  const {height}=treadSurface(elevation,0);
  const chart=localCatchment(height,()=>({rain:28,temperature:10}));
  const {size,span,centerZ}=chart;
  equal(chart.update(0,.7),true);
  equal(chart.wet,true);
  const l=chart.ledger();
  equal(l.time,240);
  equal(l.lakeLevel,0);
  ok(l.lake>0&&l.escaped>0&&l.infiltrated>0);
  ok(Math.abs(l.residual)<1e-10);
  const dx=span/size;
  for(const z of [0,-36]){
    const i=Math.floor((z-centerZ)/dx)+size/2;
    const k=i*size+size/2;
    equal(chart.bed[k],height(dx/2,(i+.5-size/2)*dx+centerZ));
    ok(chart.depth[k]>0&&Math.hypot(chart.velocityX[k],chart.velocityZ[k])>0);
  }
  for(let i=0;i<chart.bed.length;i++)if(chart.bed[i]<=0)equal(chart.depth[i],0);
  ok(Math.max(...chart.depth)>2*l.liquid/(span*span));
});

test('dry startup skips the terrain, a wet seek samples once, a dry seek clears stale fields',()=>{
  let probes=0;
  const chart=localCatchment(()=>{probes++;return 1;},t=>({rain:t>=1000&&t<2000?30:0,temperature:5}));
  const depths=chart.depth;
  equal(chart.update(0),false);
  equal(chart.update(1),false);
  equal(probes,0);
  equal(chart.update(1500),true);
  equal(chart.depth,depths);
  const wet=chart.ledger();
  equal(chart.update(1500),false);
  equal(chart.update(100),true);
  equal(chart.wet,false);
  ok(depths.every(v=>v===0));
  equal(chart.update(1500),true);
  deepEqual(chart.ledger(),wet);
  equal(probes,chart.size**2);
});

test('approach staging, direct landing and different frame cadences agree at the same weather tick',()=>{
  const terrain=(x,z)=>2+.01*x+.065*z;
  const weather=t=>({rain:18+4*Math.sin(t*.05),temperature:7,cloudCover:.6});
  const slow=localCatchment(terrain,weather),fast=localCatchment(terrain,weather);
  slow.update(0,.4);
  for(let i=1;i<=4;i++)slow.update(6*i,.4);
  let updates=0;
  for(let i=0;i<=24*30;i++)if(fast.update(i/30,.4,true))updates++;
  equal(updates,13);
  deepEqual(fast.ledger(),slow.ledger());
  deepEqual(fast.depth,slow.depth);
  deepEqual(fast.velocityX,slow.velocityX);
  deepEqual(fast.velocityZ,slow.velocityZ);
});

test('a direct landing finishes a partial cold replay and exposes the subsequent thaw',()=>{
  const chart=localCatchment((x,z)=>.4+.12*z,t=>t<0?{snow:8,hail:3,temperature:-8}:{temperature:20});
  equal(chart.update(0,.8,true),false);
  equal(chart.update(0,.8),true);
  const winter=chart.ledger();
  equal(winter.liquid+winter.lake,0);
  ok(winter.snow>0&&winter.ice>0);
  chart.update(60,.8);
  const thaw=chart.ledger();
  equal(thaw.input,winter.input);
  ok(thaw.melted>0&&thaw.liquid>0);
  ok(Math.abs(thaw.residual)<1e-10);
});

test('wet hail transfers its film to the catchment without adding precipitation',()=>{
  const chart=localCatchment(()=>1,()=>({hail:12,hailBody:{ice:3e-4,water:1e-4},temperature:0}));
  chart.update(0);
  const {input,ice,infiltrated,residual}=chart.ledger();
  const area=(chart.size-2)**2;
  ok(Math.abs(input-area*12*240/3.6e6)<1e-10);
  ok(Math.abs(ice-.75*input)<1e-10);
  ok(infiltrated>0&&Math.abs(residual)<1e-10);
});
