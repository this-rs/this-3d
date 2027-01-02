import {test} from 'node:test';
import {equal,ok,deepEqual} from 'node:assert/strict';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createSurfaceCurrent} from '../src/surface-current.js';

const size=32,span=4,dx=span/size,area=dx*dx;
const position=i=>(i+.5-size/2)*dx;
const litres=w=>w.snapshot().reduce((s,h)=>s+h,0)*area*1000;

function setup(groundAt=()=>-.125){
  const w=createSurfaceWake({size,span,groundAt});
  // Start with a dry observer. No immersion or earlier pressure should
  // be needed for a runup boundary to find the connected wet cells.
  w.update({elapsed:0,x:0,z:0,depth:0});
  return w;
}

test('a signed shore exchange carries the specified water and horizontal momentum',()=>{
  const w=setup();
  equal(w.exchange(.037,.022,.0004,.28,-.13),.0004);
  const h=w.snapshot();
  ok(h.every(v=>v>=0));
  const spread=h.filter(v=>v>0).length;
  ok(spread>1&&spread<=9);
  ok(Math.abs(litres(w)-.4)<1e-7);
  let mx=0,mz=0;
  for(let j=1;j<size-2;j++)for(let i=1;i<size-2;i++){
    const {wave,currentX,currentZ}=w.sample(position(i),position(j));
    const mass=1000*area*(.125+wave);
    mx+=mass*currentX;
    mz+=mass*currentZ;
  }
  ok(Math.abs(mx-.28)<1e-7&&Math.abs(mz+.13)<1e-7);
  equal(w.exchange(.037,.022,-.0004,-.28,.13),-.0004);
  ok(w.snapshot().every(v=>Math.abs(v)<1e-8));
  const {currentX,currentZ}=w.sample(0,0);
  ok(Math.hypot(currentX,currentZ)<1e-8);
});

test('dry cells and remote or invalid inputs reject exchange, a shallow withdrawal cannot overdraw',()=>{
  const w=setup(x=>x<0?-.008:.035);
  const initial=w.snapshot();
  for(const x of [1,span,Infinity,NaN])equal(w.exchange(x,0,.001),0);
  equal(w.exchange(-1,0,NaN),0);
  equal(w.exchange(-1,0,.001,Infinity),0);
  deepEqual(w.snapshot(),initial);
  const taken=w.exchange(-.875,.07,-.01,-35,12);
  ok(taken<0&&taken>-.01);
  ok(Math.abs(litres(w)-taken*1000)<1e-6);
  ok(w.snapshot().every(v=>v>=-.00800001));
  for(let i=1;i<=30;i++)w.update({elapsed:i/60,x:0,z:0,depth:0});
  ok(Math.abs(litres(w)-taken*1000)<1e-6);
});

test('equal return and withdrawal at separate boundary faces leave no net crest',()=>{
  const w=setup();
  for(let i=1;i<=90;i++){
    if(i<=30){
      const inVolume=w.exchange(-.49,.14,.000008,.003,0);
      equal(w.exchange(.57,.1,-inVolume,-.003,0),-inVolume);
    }
    w.update({elapsed:i/60,x:0,z:0,depth:0});
    ok(Math.abs(litres(w))<1e-6);
    if(i===1)ok(w.sample(-.49,.14).wave>0&&w.sample(.57,.1).wave<0);
  }
  w.reset();
  equal(w.exchange(0,0,.001),0);
  equal(litres(w),0);
});

test('the open-water sweep matches a full bed solve, including after a shoal enters the chart',()=>{
  const field=()=>new Float32Array(size*size);
  const solver=()=>createSurfaceCurrent(size,dx,1/60,Math.sqrt(9.81*.5),field().fill(1));
  const fast=solver(),wet=(size-2)**2;
  const state=[field(),field(),field(),field(),field(),field()];
  state[0][size*11+19]=.018;
  state[1][size*11+18]=.23;
  for(const shoal of [false,true,false]){
    const reference=solver(),expected=state.map(a=>a.slice());
    for(let j=1;j<size-1;j++)for(let i=1;i<size-1;i++){
      const k=j*size+i;
      fast.depth[k]=reference.depth[k]=shoal&&i+j<30?.16:.5;
    }
    fast.connect(wet,shoal?0:wet);
    reference.connect(wet);
    for(let i=0;i<8;i++){
      fast.step(...state,.99);
      reference.step(...expected,.99);
    }
    deepEqual(state,expected);
  }
});
