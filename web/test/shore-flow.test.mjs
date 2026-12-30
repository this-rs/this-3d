import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createShoreFlow} from '../src/shore-flow.js';

const dx=.0625,dt=1/60;
const volume=h=>h.reduce((a,b)=>a+b,0)*dx*dx;
function conserved(h,initial){
  const error=Math.abs(volume(h)-initial)/initial;
  ok(error<2e-6,`relative volume error ${error}`);
}

test('an irregular bed at rest, including dry islands, generates no flow',()=>{
  const n=48,{bed,water,u,v,step}=createShoreFlow(n,dx);
  for(let k=0;k<water.length;k++){
    const x=k%n,z=Math.floor(k/n);
    bed[k]=.054*Math.sin(.51*x)+.06*Math.cos(.38*z)-.023;
    water[k]=Math.max(0,-bed[k]);
  }
  const initial=water.slice();
  for(let i=0;i<120;i++)step(dt);
  deepEqual(water,initial);
  ok(u.every(q=>q===0)&&v.every(q=>q===0));
});

test('a changing tidal force respects dry sills and closed faces on every substep',()=>{
  const n=25,{bed,water,u,v,step}=createShoreFlow(n,dx);
  for(let k=0;k<water.length;k++){
    bed[k]=k%n===12?.08:-.04;
    water[k]=Math.max(0,-bed[k]);
  }
  const half=volume(water)/2;
  for(const sign of [1,-1]){
    for(let i=0;i<60;i++)step(1/20,undefined,{east:sign*6e-7,south:0});
    for(let j=0;j<n;j++){
      equal(water[n*j+12],0);
      for(const x of [11,12,n-1])equal(u[n*j+x],0);
      equal(v[n*(n-1)+j],0);
    }
    for(const x of [0,13]){
      ok(sign*(water[x+11]-water[x])>0);
      conserved(water.filter((_,k)=>k%n>=x&&k%n<x+12),half);
    }
  }
});

test('nanometre-scale transfers tilt a shallow closed pool then come to rest',()=>{
  const n=6,{bed,water,u,v,step}=createShoreFlow(n,dx);
  const tide={east:6e-7,south:-3e-7};
  bed.fill(-.04);
  for(let k=0;k<water.length;k++)water[k]=-bed[k];
  const initial=volume(water);
  for(let i=0;i<1200;i++)step(dt,null,tide);
  const rise=(a,b)=>(water[b]-water[a])*9.81/((n-1)*dx);
  ok(Math.abs(rise(0,n-1)-tide.east)<1e-13);
  ok(Math.abs(rise(0,n*(n-1))-tide.south)<1e-13);
  ok(u.every(q=>Math.abs(q)<1e-13)&&v.every(q=>Math.abs(q)<1e-13));
  ok(Math.abs(volume(water)-initial)<1e-15);
});

test('two basins remain separate until the upstream level overtops a sill',()=>{
  const n=25,ridge=12,{bed,water,step}=createShoreFlow(n,dx);
  for(let k=0;k<water.length;k++){
    const x=k%n;
    if(x===ridge)bed[k]=.045;
    if(x<ridge)water[k]=.032;
  }
  const initial=water.slice();
  for(let i=0;i<60;i++)step(dt);
  deepEqual(water,initial);
  for(let k=0;k<water.length;k++)if(k%n<ridge)water[k]=.068;
  const filled=volume(water);
  for(let i=0;i<120;i++)step(dt);
  conserved(water,filled);
  ok(water[ridge+n*10]>.001);
  ok(water[ridge+4+n*10]>.002);
});

test('a pulse forks around dry sand, meets across the lee and continues downhill',()=>{
  const n=49,c=24,{bed,water,u,v,step}=createShoreFlow(n,dx);
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const k=z*n+x,d=Math.abs(x-c);
    const island=z>=13&&z<=25&&d<2;
    const bank=d>(z<9||z>=30?2:4);
    bed[k]=(island||bank?.3:0)-.004*z;
    if(z<8&&d<=2)water[k]=.064;
  }
  const initial=volume(water);
  let left=0,right=0,inflow=0,exit=0;
  for(let i=0;i<300;i++){
    step(dt);
    for(let z=13;z<=25;z++)for(let x=c-1;x<=c+1;x++)equal(water[z*n+x],0);
    for(let d=2;d<=4;d++){
      left+=v[17*n+c-d]*dt*dx;
      right+=v[17*n+c+d]*dt*dx;
    }
    // Count only simultaneous inflow from both sides of the centre cell.
    for(let z=26;z<33;z++)inflow+=Math.max(0,Math.min(u[z*n+c-1],-u[z*n+c]))*dt*dx;
    exit+=v[32*n+c]*dt*dx;
  }
  ok(left>.3*initial&&right>.3*initial);
  ok(Math.abs(left-right)<1e-5*initial);
  ok(inflow>.04*initial&&exit>.08*initial);
  conserved(water,initial);
});

test('shared discharges stay positive in depth and conserve litres during rapid drawdown',()=>{
  const n=48,{bed,water,u,v,step}=createShoreFlow(n,dx);
  for(let k=0;k<water.length;k++){
    const x=k%n,z=Math.floor(k/n);
    bed[k]=.015*Math.sin(x*.48)+.018*Math.cos(z*.29);
    water[k]=x<n/3?.11-bed[k]:0;
  }
  const initial=volume(water);
  const a=9*n+9;
  // Simultaneous outward impulses, followed by a variable frame cadence.
  u[a]=v[a]=1;
  u[a-1]=v[a-n]=-1;
  for(let i=0;i<360;i++){
    step(i%3===0?1/20:dt);
    ok(water.every(h=>h>=0&&h<.2));
    ok(u.every(Number.isFinite)&&v.every(Number.isFinite));
    conserved(water,initial);
  }
  for(let i=0;i<n;i++){
    equal(u[(i+1)*n-1],0);
    equal(v[water.length-n+i],0);
  }
  ok(water[n*n-1]>.005);
});

test('swash climbs an initially dry slope and drains back under gravity',()=>{
  const n=128,{bed,water,u,step}=createShoreFlow(n,dx);
  for(let k=0;k<water.length;k++){
    const x=k%n;
    bed[k]=.0016*(x-42);
    water[k]=Math.max(0,-bed[k])+Math.max(0,.041*(1-Math.abs(x-32)/9));
  }
  const initial=volume(water),probe=64*n+48;
  equal(water[probe],0);
  for(let i=0;i<150;i++)step(dt);
  const high=water[probe];
  ok(high>.004&&u[probe-1]>0);
  for(let i=0;i<150;i++)step(dt);
  ok(water[probe]<.25*high&&u[probe-1]<0);
  conserved(water,initial);
});

test('only the accepted face discharge changes the free volume beside a fixed reservoir',()=>{
  const n=24,fixed=new Uint8Array(n*n);
  const {bed,water,u,step}=createShoreFlow(n,dx,fixed);
  for(let k=0;k<water.length;k++){
    fixed[k]=k%n<8?1:0;
    bed[k]=-0.06;
    water[k]=fixed[k]?.085:.06;
  }
  const initial=volume(water);
  let accepted=0,calls=0;
  // Include internal substeps. The other domain can accept only 40%.
  for(let i=0;i<30;i++)step(1/20,time=>{
    calls++;
    for(let k=7;k<water.length;k+=n){
      u[k]*=.4;
      accepted+=u[k]*time*dx;
    }
  });
  ok(calls>30&&accepted>.003);
  ok(Math.abs(volume(water)-initial-accepted)<1e-7);
  for(let k=0;k<water.length;k++)if(fixed[k])equal(water[k],.085);
});
