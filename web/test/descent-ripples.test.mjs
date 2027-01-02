import {test} from 'node:test';
import {ok,equal,deepEqual,throws} from 'node:assert/strict';
import {createContactRipples} from '../src/contact-ripples.js';
import {createSurfaceWake} from '../src/surface-wake.js';

const size=128,span=9,spacing=span/size,dt=1/60;
const buffer=()=>new Float32Array(4*size*size);
function chart(depth=new Float32Array(size*size).fill(.5),drops=false){
  const data=buffer();
  const field=createContactRipples({size,spacing,depth,data,dt,drops});
  const height=(x,z=0)=>{
    const sample={wave:0,vertical:0,slopeX:0,slopeZ:0};
    field.sample(sample,x,z);
    return sample.wave;
  };
  return {field,height,data};
}

test('a contact makes a trough and a travelling crest without adding water',()=>{
  const {field,height,data}=chart();
  equal(field.encode(),false);
  field.load(0,0,0,0,.074,.1);
  field.step();
  ok(field.encode());
  ok(height(0)<0);
  equal(height(.2),0);
  const h=data.filter((_,k)=>k%4===2);
  ok(Math.max(...h)>0);
  ok(Math.abs(h.reduce((a,b)=>a+b,0))<1e-8);
  let peak=0;
  for(let i=0;i<60;i++){
    field.step();
    peak=Math.max(peak,height(.2));
    ok(Math.abs(height(.2)-height(0,.2))<1e-8);
  }
  ok(peak>1e-5);
  for(let i=0;i<480&&field.active;i++)field.step();
  field.encode();
  equal(field.active,false);
  ok(data.every(x=>x===0));
});

test('the short waves cannot cross a dry spit or be generated on it',()=>{
  const depth=new Float32Array(size*size).fill(.5);
  for(let j=0;j<size;j++)depth.fill(0,j*size+62,j*size+66);
  const {field,height}=chart(depth);
  field.load(0,0,1,1,.05,.1);
  equal(field.active,false);
  field.load(-.32,0,-1,.3,.08,.07);
  let peak=0;
  for(let i=0;i<120;i++){
    field.step();
    peak=Math.max(peak,Math.abs(height(-.27)));
    equal(height(0),0);
    equal(height(.27),0);
  }
  ok(peak>1e-5);
});

test('a runoff strike scales with normal impulse and propagates without adding water or foam',()=>{
  const a=chart(undefined,true),b=chart(undefined,true);
  // Two equal packets (0.8 g), one falling twice as fast.
  a.field.strike(0,0,.0008);
  b.field.strike(0,0,.0016);
  let crest=0,trough=0;
  for(let i=0;i<75;i++){
    a.field.step();
    b.field.step();
    ok(b.field.encode());
    const far=b.height(.14);
    if(!i){
      ok(b.height(0)<0);
      equal(far,0);
    }
    ok(Math.abs(b.height(0)-2*a.height(0))<1e-8);
    ok(Math.abs(far-b.height(0,.14))<1e-8);
    crest=Math.max(crest,far);
    trough=Math.min(trough,far);
    let sum=0,air=0;
    for(let k=2;k<b.data.length;k+=4){
      sum+=b.data[k];
      air+=Math.abs(b.data[k+1]);
    }
    ok(Math.abs(sum)<1e-8);
    equal(air,0);
  }
  ok(crest>1e-5&&trough< -1e-5);
});

test('the drop band rejects dry ground and hands off to the parent at its boundary',()=>{
  const dry=chart(new Float32Array(size*size),true);
  dry.field.strike(0,0,.0016);
  equal(dry.field.active,false);
  const {field}=chart(undefined,true);
  const full=field.strike(0,0,.0016);
  const partial=field.strike(.6,0,.0016);
  ok(partial>0&&partial<full&&full<1);
  equal(field.strike(.75,0,.0016),0);
});

test('the final drop wakes an idle chart, stays in world space and uploads its last clear',()=>{
  function launch(){
    const dropData=buffer(),surfaceData=buffer();
    const wake=createSurfaceWake({size,span,dropData,surfaceData,groundAt:()=>-2});
    const tick=(i,x=0)=>wake.update({elapsed:i*dt,depth:0,x,z:0});
    tick(0);
    equal(wake.active,false);
    wake.impact(0,0,0,.1,.0016);
    ok(wake.active);
    return {wake,dropData,surfaceData,tick};
  }
  const a=launch(),b=launch();
  for(let i=1;i<=5;i++){
    ok(a.tick(i));
    ok(b.tick(i,2*spacing));
  }
  // Both even-sized charts straddle world zero with four central texels.
  const centre=data=>{
    const cell=(x,y)=>data[4*(x+y*size)+2];
    return (cell(63,63)+cell(64,63)+cell(63,64)+cell(64,64))/4;
  };
  ok(Math.abs(centre(a.dropData))>1e-5);
  ok(Math.abs(a.wake.sample(0,0).wave-centre(a.surfaceData)-centre(a.dropData))<1e-8);
  // Two coarse cells equal twelve drop cells. Compare normals as well as heights.
  for(let j=40;j<88;j++){
    const offset=4*(j*size+40);
    deepEqual(a.dropData.subarray(offset,offset+48*4),b.dropData.subarray(offset-12*4,offset+36*4));
  }
  b.wake.reset();
  equal(b.wake.active,false);
  ok(b.dropData.every(x=>x===0));
  let uploaded=false;
  for(let i=6;i<360&&a.wake.active;i++)uploaded=a.tick(i);
  ok(uploaded);
  equal(a.wake.active,false);
  ok(a.dropData.every(x=>x===0));
});

test('legacy spray leaves the optional drop chart untouched and produces the same wake',()=>{
  const dropData=buffer();
  function spray(drops){
    const rippleData=buffer(),surfaceData=buffer();
    const wake=createSurfaceWake({size,span,rippleData,surfaceData,groundAt:()=>-2,dropData:drops});
    wake.update({elapsed:0,x:0,z:0});
    wake.impact(0,0,0,.1);
    wake.update({elapsed:dt,x:0,z:0});
    return {rippleData,surfaceData};
  }
  const legacy=spray();
  ok(legacy.rippleData.some(x=>x!==0));
  deepEqual(spray(dropData),legacy);
  ok(dropData.every(x=>x===0));
});

function experiment(x,frames){
  const rippleData=buffer(),surfaceData=buffer();
  const wake=createSurfaceWake({size,span,rippleData,surfaceData,groundAt:()=>-5});
  const update=(x,elapsed)=>wake.update({x,z:0,elapsed,depth:5,contacts:[],reactions:[]});
  update(0,0);
  wake.impact(0,0,0,.14);
  for(let i=1;i<=frames;i++)update(x,i*4*dt/frames);
  return {wake,rippleData,surfaceData};
}
test('recentring with a pending droplet keeps the impact at its world position',()=>{
  const a=experiment(0,4),b=experiment(2*spacing,4);
  ok(a.rippleData.some(x=>x!==0));
  for(let j=20;j<108;j++)for(let i=20;i<108;i++){
    const k=4*(i+size*j)+2;
    equal(a.rippleData[k],b.rippleData[k-4*6]);
  }
});

test('render data matches the sampled surface at both resolutions, independent of frame grouping',()=>{
  const a=experiment(0,4),b=experiment(0,2);
  deepEqual(a.rippleData,b.rippleData);
  deepEqual(a.surfaceData,b.surfaceData);
  // Parent texel (64,64) coincides with child texel (65,65).
  const h=a.surfaceData[4*(64+size*64)+2],fine=a.rippleData[4*(65+size*65)+2];
  ok(Math.abs(fine)>1e-6);
  ok(Math.abs(a.wake.sample(spacing/2,spacing/2).wave-h-fine)<1e-8);
  a.wake.reset();
  ok(a.rippleData.every(x=>x===0));
  equal(a.wake.sample(0,0).wave,0);
});

test('invalid charts and unstable time steps are rejected before simulation',()=>{
  throws(()=>createSurfaceWake({dropData:buffer()}),/bathymetry/);
  throws(()=>createSurfaceWake({dropData:new Float32Array(2),groundAt:()=>-5}),/channels/);
  throws(()=>createSurfaceWake({rippleData:buffer()}),/bathymetry/);
  throws(()=>createSurfaceWake({rippleData:new Float32Array(2),groundAt:()=>-5}),/channels/);
  throws(()=>createContactRipples({data:buffer(),size,spacing,dt:1}),/Unstable/);
});

test('only breaking crests entrain surface air, then it drifts with the current and drains',()=>{
  function launch(pressure,velocity){
    const {field,data}=chart();
    const flowX=new Float32Array(size*size).fill(velocity);
    const flowZ=new Float32Array(size*size);
    field.load(0,0,0,0,.074,pressure);
    let centre=0,total=0;
    for(let i=1;i<=95;i++){
      field.step(flowX,flowZ);
      if(i!==12&&i!==95)continue;
      field.encode();
      let sum=0,moment=0;
      for(let k=0;k<size*size;k++){
        const air=data[k*4+3];
        ok(air>=0&&air<=1);
        sum+=air;
        moment+=air*((k%size)-(size-1)/2);
      }
      if(i===12){total=sum;centre=moment/(sum||1);}
      else ok(sum<.001);
    }
    return {centre,total};
  }
  equal(launch(.02,.45).total,0);
  const a=launch(1.1,.45),b=launch(1.1,-.45);
  ok(a.total>1&&a.centre>1);
  ok(Math.abs(a.centre+b.centre)<1e-5);
  ok(Math.abs(a.total-b.total)<1e-5);
});

test('a moving hand leaves crests on opposite sides when its direction is reversed',()=>{
  function skim(direction){
    const rippleData=buffer();
    const w=createSurfaceWake({size,span,rippleData,groundAt:()=>-5});
    for(let i=0;i<10;i++){
      const hand={x:(i-9)*dt*direction*1.6,y:0,z:0,nx:1,ny:0,nz:0};
      w.update({elapsed:i*dt,depth:5,x:0,z:0,contacts:[hand],reactions:[]});
    }
    return rippleData;
  }
  const left=skim(-1),right=skim(1);
  let peak=0;
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const a=4*(i+j*size),b=4*((size-1-i)+j*size);
    ok(Math.abs(left[a+2]-right[b+2])<1e-6);
    ok(Math.abs(left[a]+right[b])<1e-5);
    peak=Math.max(peak,left[a+2]);
  }
  ok(peak>.0005);
});
