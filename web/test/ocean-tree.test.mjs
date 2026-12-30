import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bindDescent} from '../src/descent.js';
import {observerFrame} from '../src/lunar-sky.js';
import {createPlanetCurrents,readPlanetCurrents,localCurrent,windSlab} from '../src/ocean-currents.js';

const module=new WebAssembly.Module(readFileSync(new URL('../build/generation.wasm',import.meta.url)));
const solver={descend:bindDescent(new WebAssembly.Instance(module).exports)};
const westWind=[0,0,-14];
const ridge=(x,y)=>Math.abs(Math.atan2(x,y))<Math.PI/260?10:-100;
const strait=(x,y,z)=>Math.abs(z)<.035?-100:ridge(x,y);
const close=(a,b,tol=1e-8)=>ok(Math.abs(a-b)<tol,`${a} vs ${b}`);
const passage=createPlanetCurrents({height:strait,solver,budget:4096});

test('a passage smaller than one parent opens through a ridge without losing water',()=>{
  const wall=createPlanetCurrents({height:ridge,budget:4096});
  const centre=observerFrame();
  equal(wall.localResponse(centre),null);
  ok(passage.localResponse(centre)(westWind).east>.2);
  equal(passage.localResponse(observerFrame(6,.1)),null);
  for(const c of [wall,passage]){
    ok(c.residual<1.01e-8);
    ok(c.leaves<=4096&&c.leaves>c.width*c.width/2);
    ok(c.levels>3);
    ok(c.leaves<.1*c.width*c.width/2*4**(c.levels-1));
  }
});

test('native descent certifies each scale and the unbundled fallback reproduces the same tree',()=>{
  for(const {receipt} of passage.scales){
    equal(receipt.status,'ok');
    equal(receipt.scales.length,2);
    ok(receipt.scales.every(s=>!s.cut&&s.parts===s.proved));
  }
  deepEqual(passage.bytes,createPlanetCurrents({height:strait,budget:4096}).bytes);
  const tight=createPlanetCurrents({height:strait,budget:450,solver});
  ok(tight.leaves<=450&&tight.scales.some(s=>s.split<s.cuts+s.slopes));
  deepEqual(tight.bytes,createPlanetCurrents({height:strait,budget:450}).bytes);
  throws(()=>createPlanetCurrents({height:ridge,budget:513,solver:{descend:()=>({status:'unknown'})}}),
    /Unresolved ocean detail/);
});

test('pure zonal flow retains the slab balance across nonuniform latitudes and both poles',()=>{
  const ocean=createPlanetCurrents({height:()=>-100,budget:4096});
  ok(ocean.residual<1.01e-8);
  for(const lat of [0,5,-12,24,-33,45,85]){
    const b=observerFrame(lat,12),flow=ocean.localResponse(b)(westWind);
    const expected=windSlab(14*Math.cos(lat*Math.PI/180),0,b[5],30);
    close(flow.east,expected.east,.004);close(flow.south,0,.001);
  }
  const field=ocean.displacementField();
  field.set([2,-7,-13]);
  for(const lat of [-90,-70,-6,0,15,32,89,90]){
    const at=lon=>field.at(...observerFrame(lat,lon).slice(3,6));
    const a=at(-180+1e-7),b=at(180-1e-7);
    a.forEach((v,i)=>close(v,b[i]));
    if(Math.abs(lat)===90)a.forEach((v,i)=>close(v,at(120)[i]));
    for(const lon of [-90,-45,45,90]){
      const l=at(lon-1e-7),r=at(lon+1e-7);
      l.forEach((v,i)=>close(v,r[i],2e-5));
    }
  }
});

// Reproduce the shader's texelFetch and bilinear accesses independently
// of the CPU tree walker, including quads that straddle a texture row.
function atlasSample({width,height,data},lat,lon,travel){
  const u=(lon+180)/360*width%width,v=(90-lat)/360*width;
  let i=Math.floor(u),j=Math.min(width/2-1,Math.floor(v)),s=u-i,t=v-j;
  for(let level=0;level<10;level++){
    const k=4*(i+width*j);
    i=data[k];j=data[k+1];
    if(!data[k+2])return [0,0,0];
    if(data[k+2]<0){
      const o=4*(i+width*j);
      return [0,1,2].map(c=>travel.reduce((sum,w,d)=>{
        const m=o+c+4*d*width*height;
        const row=n=>data[n]*(1-s)+data[n+4]*s;
        return sum+w*(row(m)*(1-t)+row(m+4*width)*t);
      },0));
    }
    const a=Number(s>=.5),b=Number(t>=.5);
    i+=a+2*b;s=2*s-a;t=2*t-b;
  }
  throw Error('Cyclic atlas');
}

test('orbital atlas, software drift and gameplay agree after transfer, even at the seam',()=>{
  const actual=readPlanetCurrents(passage.bytes.slice());
  const atlas=actual.atlas(),field=actual.displacementField();
  for(const travel of [westWind,[140,53,-161],[-34,-20,190]]){
    field.set(travel);
    for(const lat of [-90,-40,0,.5,1.9,5,45,70,90])for(const lon of [-180,-60,-5,-.4,0,3,179.91,180]){
      const b=observerFrame(lat,lon),f=actual.localResponse(b)?.(travel)??{east:0,south:0};
      const gpu=localCurrent(b,atlasSample(atlas,lat,lon,travel));
      const cpu=localCurrent(b,field.at(...b.slice(3,6)));
      for(const key of ['east','south']){close(f[key],gpu[key]);close(f[key],cpu[key]);}
    }
  }
});

test('a dry planet stores no current vectors and invalid trees fail before sampling',()=>{
  const dry=createPlanetCurrents({height:()=>1});
  equal(dry.residual,0);equal(dry.wet,0);equal(dry.count,0);
  equal(dry.localResponse(observerFrame()),null);
  throws(()=>readPlanetCurrents(dry.bytes.slice(1)),RangeError);
  const broken=passage.bytes.slice();
  broken[7]=3;
  throws(()=>readPlanetCurrents(broken),RangeError);
  throws(()=>createPlanetCurrents({height:()=>NaN}),RangeError);
  throws(()=>createPlanetCurrents({height:ridge,budget:2}),RangeError);
  throws(()=>dry.displacementField().at(0,0,0),RangeError);
});
