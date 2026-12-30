import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createShore} from '../examples/descent/shore.js';

const size=32,dx=1/16;
function beach(t,level=time=>.054*Math.sin(3.2*time)){
  let calls=0;
  const lake={time:0,height(){calls++;return level(lake.time);}};
  const shore=createShore({groundAt:x=>.16*x,lake,size,dx});
  const data=shore.uniforms.shoreWater.value.image.data;
  const chart=shore.uniforms.shoreChart.value;
  t.after(()=>shore.dispose());
  function draw(time,x=0,z=0,near=true){
    calls=0;
    shore.update(x,z,time,near);
    return calls;
  }
  return {draw,data,chart,lake};
}

test('receding water leaves a fading wet trace on previously dry sand',t=>{
  const {draw,data}=beach(t,time=>time<1.51?.075:-.035);
  draw(0);
  const dry=data.slice();
  for(let i=1;i<=90;i++)draw(i/60);
  const flooded=data.slice();
  for(let i=91;i<=480;i++)draw(i/60);
  const exposed=data.slice();
  for(let i=481;i<=600;i++)draw(i/60);
  // R encodes signed depth (52 at zero, 1200 units/m), B retained moisture.
  let traces=0;
  for(let k=0;k<data.length;k+=4){
    if(dry[k+2]||flooded[k]<64||exposed[k]>53)continue;
    if(exposed[k+2]>32&&data[k+2]<exposed[k+2]&&data[k+2]>0)traces++;
  }
  ok(traces>size,`only ${traces} wet sand cells after backwash`);
});

test('moving the chart preserves the overlapping world-space depth and moisture',t=>{
  const {draw,data,chart}=beach(t);
  for(let i=0;i<=60;i++)draw(i/60);
  const previous=data.slice();
  draw(1,4*dx,-4*dx);
  equal(chart.x,4*dx);
  equal(chart.y,-4*dx);
  // Exclude the outer stencil where newly sampled dry neighbours can
  // change signed depth extrapolation even when no time has elapsed.
  for(let j=5;j<size-1;j++){
    const a=4*(j*size+1),b=4*((j-4)*size+5),length=4*(size-6);
    deepEqual(data.subarray(a,a+length),previous.subarray(b,b+length));
  }
});

test('20 and 60 Hz presentation sample the same lake clock and shore solution',t=>{
  const slow=beach(t),fast=beach(t);
  for(let i=0;i<=150;i++){
    fast.draw(i/60);
    if(i%3===0){
      slow.draw(i/60);
      equal(slow.lake.time,i/60);
      deepEqual(slow.data,fast.data);
    }
  }
});

test('one shore texture per draw keeps every intervening hand and lake exchange',t=>{
  function make(deferPresentation){
    const flux=[0,0,0,0];
    const lake={time:0,height(x,z){return .045*Math.sin(this.time*5+x-z);}};
    const shore=createShore({groundAt:x=>.16*x,lake,size,dx,deferPresentation,
      exchange(x,z,volume,jx,jz){
        flux[0]++;
        flux[1]+=volume;
        flux[2]+=jx;
        flux[3]+=jz;
        return volume;
      }});
    t.after(()=>shore.dispose());
    return {shore,flux,map:shore.uniforms.shoreWater.value};
  }
  const direct=make(false),batch=make(true);
  let version=batch.map.version;
  for(let i=0;i<=120;i++){
    const time=i/60,x=.21*Math.sin(time*5);
    const hand={x:-.27,y:.14*Math.sin(time*7),z:.4*Math.sin(time*4)};
    for(const {shore} of [direct,batch])shore.update(x,0,time,true,[hand]);
    equal(batch.map.version,version);
    deepEqual(batch.flux,direct.flux);
    if(i%15)continue;
    batch.shore.publish();
    equal(batch.map.version,++version);
    deepEqual(batch.map.image.data,direct.map.image.data);
    batch.shore.publish();
    equal(batch.map.version,version);
  }
  ok(batch.flux[0]>0);
  // Leaving the beach before the draw discards only the obsolete upload.
  for(const {shore} of [direct,batch]){
    shore.update(0,0,2.1,true);
    shore.update(0,0,2.2,false);
    shore.publish();
  }
  equal(batch.map.version,version);
  for(const {shore} of [direct,batch]){
    shore.update(0,0,8,true);
    shore.publish();
  }
  equal(batch.map.version,version+1);
  deepEqual(batch.map.image.data,direct.map.image.data);
});

test('returning from dry land or an absent chart does not replay the skipped frames',t=>{
  const {draw,chart}=beach(t);
  draw(0);
  const oneTick=draw(1/60);
  ok(oneTick>0);
  for(let i=2;i<=61;i++)draw(i/60,4);
  equal(chart.z,0);
  const resumed=draw(62/60);
  ok(chart.z>0&&resumed<=oneTick,`sampled ${resumed} reservoir cells instead of at most ${oneTick}`);
  equal(draw(63/60),oneTick);
  draw(64/60,0,0,false);
  equal(chart.z,0);
  equal(draw(100),0);
  ok(chart.z>0);
  equal(draw(100+1/60),oneTick);
});

test('the water stays clear on a stationary bed and aeration recedes after a surge',t=>{
  const {draw,data}=beach(t,time=>time<1?0:time<2?.07:0);
  const air=()=>data.reduce((sum,value,i)=>sum+(i%4===3?value:0),0);
  for(let i=0;i<60;i++)draw(i/60);
  equal(air(),0);
  let peak=0;
  for(let i=60;i<240;i++){
    draw(i/60);
    peak=Math.max(peak,air());
  }
  ok(peak>0);
  for(let i=240;i<=900;i++)draw(i/60);
  ok(air()<.01*peak);
});

test('the measured boundary flux reverses on backwash, outside deep water and at a fixed cadence',t=>{
  function collect(hz){
    let incoming=0,returned=0,impulse=0;
    const lake={time:0,height(){return this.time<1.01?.03:-.01;}};
    const shore=createShore({groundAt:x=>.16*x,lake,size,dx,exchange(x,z,volume,jx,jz){
      ok(x<0&&Math.abs(z)<1);
      if(volume>0)returned+=volume;
      else incoming-=volume;
      impulse+=jx;
      ok(Math.abs(jz)<1e-9);
      return volume;
    }});
    t.after(()=>shore.dispose());
    for(let i=0;i<=5*hz;i++)shore.update(0,0,i/hz,true);
    const total=incoming+returned;
    ok(incoming>.001&&returned>.001&&impulse<0);
    for(let i=1;i<=hz;i++)shore.update(-8,0,5+i/hz,true);
    equal(incoming+returned,total);
    return {incoming,returned,impulse};
  }
  deepEqual(collect(60),collect(20));
});

test('a submerged hand sends a decaying wave across the coupled shoreline',t=>{
  const groundAt=x=>.16*x;
  const wake=createSurfaceWake({groundAt,size:64,span:6});
  const lake={sample:wake.sample,height:(x,z)=>wake.sample(x,z).wave};
  let net=0,passed=0;
  const shore=createShore({groundAt,lake,size,dx,exchange(x,z,volume,jx,jz){
    const accepted=wake.exchange(x,z,volume,jx,jz);
    net+=accepted;
    passed+=Math.abs(accepted);
    return accepted;
  }});
  t.after(()=>shore.dispose());
  let peak=0,last=0;
  for(let i=0;i<=360;i++){
    const elapsed=i/60;
    wake.update({x:0,z:0,depth:0,elapsed,contacts:[],reactions:[]});
    const points=i>10&&i<28?[{x:-.25,y:0,z:0}]:[];
    shore.update(0,0,elapsed,true,points);
    if(i===10)equal(passed,0);
    last=wake.snapshot().reduce((a,b)=>Math.max(a,Math.abs(b)),0);
    peak=Math.max(peak,last);
  }
  ok(peak>.0001&&peak<.01);
  ok(last<peak*.05);
  ok(passed>1e-5&&Math.abs(net)<.02*passed);
});

test('tidal acceleration drives lake and shore at rest without imposing ocean height',t=>{
  for(const sign of [-1,0,1]){
    const tide={height:.33,east:sign*6e-7,south:-sign*3e-7};
    const groundAt=x=>x<0?-.15:-.04;
    const wake=createSurfaceWake({groundAt,size,span:4,tide});
    const lake={sample:wake.sample,height:(x,z)=>wake.sample(x,z).wave};
    const shore=createShore({groundAt,lake,exchange:wake.exchange,size,dx,tide});
    t.after(()=>shore.dispose());
    for(const elapsed of [0,1/60]){
      wake.update({x:0,z:0,depth:.04,elapsed,reactions:[],contacts:[]});
      shore.update(0,0,elapsed,true);
    }
    for(const water of [wake.sample(-1,0),shore.sample(.25,0)]){
      // The dispersive solver already feels the closed ends. The
      // elevation response here is below one picometre on this tick.
      if(sign)ok(Math.abs(water.wave)<1e-12);
      else equal(water.wave,0);
      // One second/60 of impulse, attenuated by bed drag and dispersion.
      ok(Math.abs((water.currentX??0)-tide.east/60)<1e-9);
      ok(Math.abs((water.currentZ??0)-tide.south/60)<5e-10);
    }
  }
});

test('a tidal current below texture resolution avoids redundant shore uploads',t=>{
  const lake={height:()=>0},tide={east:6e-7,south:0};
  const shore=createShore({groundAt:x=>x<0?-.15:-.04,lake,size,dx,tide});
  t.after(()=>shore.dispose());
  const map=shore.uniforms.shoreWater.value;
  shore.update(0,0,0,true);
  const version=map.version;
  for(let i=1;i<=20;i++)shore.update(0,0,i/60,true);
  ok(shore.sample(.25,0).currentX>0);
  equal(map.version,version);
  lake.height=()=>.02;
  shore.update(0,0,21/60,true);
  equal(map.version,version+1);
});

test('the shore requests only the missing normal inflow and carries tangential momentum',t=>{
  function draw(currentX){
    const lake={height:()=>.012,sample:()=>({wave:.012,currentX,currentZ:.04})};
    let net=0,impulse=0;
    const shore=createShore({size,dx,groundAt:x=>x<0?-.08:-.06,lake,exchange(x,z,volume,jx,jz){
      net+=volume;
      impulse+=jz;
      return volume;
    }});
    t.after(()=>shore.dispose());
    shore.update(0,0,0,true);
    shore.update(0,0,1/60,true);
    ok(net<0&&Math.abs(impulse/(1000*net)-.04)<1e-6);
    return -net;
  }
  const resting=draw(0);
  ok(draw(.02)<resting&&draw(-.02)>resting);
});

test('a sole lowers the sand, preserves the column and lets neighbouring water fill it',t=>{
  let hollow=0;
  const x=-3.5*dx,z=.5*dx;
  const groundAt=(a,b)=>.16*a-(Math.hypot(a-x,b-z)<dx*.6?hollow:0);
  const shore=createShore({groundAt,lake:{height:()=>0},size,dx});
  t.after(()=>shore.dispose());
  equal(shore.sample(x,z),undefined);
  shore.update(0,0,0,true);
  equal(shore.sample(-.7,0),undefined);
  equal(shore.sample(2,0),undefined);
  equal(shore.sample(.25,0).waterDepth,0);
  const before=shore.sample(x,z);
  ok(Math.abs(before.wave)<1e-6&&before.waterDepth>0);
  hollow=.019;
  shore.refreshBed(x,z);
  const lower=shore.sample(x,z);
  equal(lower.waterDepth,before.waterDepth);
  ok(Math.abs(lower.wave+hollow)<1e-6);
  shore.update(0,0,1/60,true);
  const fill=shore.sample(x,z);
  ok(fill.vertical>0&&fill.waterDepth>before.waterDepth);
  ok(shore.sample(x-dx,z).currentX>0);
  ok(shore.sample(x+dx,z).currentX<0);
  shore.update(0,0,1/60,false);
  equal(shore.sample(x,z),undefined);
});

test('overlapping contacts never displace a shallow column twice',t=>{
  function draw(count){
    const shore=createShore({groundAt:x=>.16*x,lake:{height:()=>0},size,dx});
    t.after(()=>shore.dispose());
    const p={x:-.27,y:0,z:.03};
    shore.update(0,0,0,true,Array(count).fill(p));
    shore.update(0,0,1/60,true,Array(count).fill(p));
    return shore.uniforms.shoreWater.value.image.data;
  }
  const dry=draw(0),one=draw(1);
  ok(one.some((v,i)=>v!==dry[i]));
  deepEqual(draw(2),one);
});
