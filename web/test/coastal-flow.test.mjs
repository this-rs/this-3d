import {test,after} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createGeneration} from '../src/generation.js';
import {createCoastalFlow} from '../src/coastal-flow.js';
import {worldFrame} from '../examples/descent/world.js';

const solver=await createGeneration(await readFile(new URL('../build/generation.wasm',import.meta.url)));
after(()=>solver.dispose());
const close=(a,b,tolerance=1e-6)=>ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);
const east={currentX:1,currentZ:0,offsetX:4,offsetZ:0};
const south={currentX:0,currentZ:1,offsetX:0,offsetZ:4};
const width=32,size=32,chart={width,size,solver};

test('deep water skips both charts and a uniform shoal admits the exact drag solution',()=>{
  let calls=0;
  const height=()=>{calls++;return -8;};
  equal(createCoastalFlow({...chart,deep:true,height}),null);
  equal(calls,0);
  equal(createCoastalFlow({...chart,height}),null);
  equal(calls,size*size);
  for(const d of [7.999,2,.05,0,-1]){
    const flow=createCoastalFlow({...chart,height:()=>3-d,level:3});
    const v=flow.sample(0,0,east),bed=flow.sampleBed(0,0);
    const gain=d>0 ? d*(1+.45/8)/(d+.45) : 0;
    close(v.currentX,gain);equal(v.currentZ,0);
    close(v.offsetX,4*gain);equal(v.offsetZ,0);
    close(bed.depth,d);equal(bed.slopeX,0);equal(bed.slopeZ,0);equal(bed.shear,0);
    equal(flow.receipt,null);
    equal(flow.residual,0);
  }
});

test('world-space sampling matches both clamped, cell-centred textures on a rectangular chart',()=>{
  const x=41,z=-50,level=3,dx=2,dz=.5;
  const height=(u,v)=>1+.125*(u-x)+.25*(v-z);
  const flow=createCoastalFlow({...chart,x,z,level,width:size*dx,length:size*dz,height});
  const v={currentX:-.3,currentZ:.7,offsetX:7,offsetZ:-3},out={};
  equal(flow.data.length,4*size*size);equal(flow.bathymetry.length,flow.data.length);
  for(let j=0,k=0;j<size;j++)for(let i=0;i<size;i++,k+=4){
    const u=x+(i+.5-size/2)*dx,w=z+(j+.5-size/2)*dz;
    equal(flow.sampleBed(u,w,out),out);
    close(out.depth,level-height(u,w));
    close(out.slopeX,.125);close(out.slopeZ,.25);
    ok(out.shear>=0&&out.shear<1);
    deepEqual([...flow.bathymetry.subarray(k,k+4)],[out.depth,out.slopeX,out.slopeZ,out.shear]);
    const [a,b,c,d]=flow.data.subarray(k,k+4);
    equal(flow.sample(u,w,v,out),out);
    close(out.currentX,a*v.currentX+c*v.currentZ);
    close(out.currentZ,b*v.currentX+d*v.currentZ);
    close(out.offsetX,a*v.offsetX+c*v.offsetZ);
    close(out.offsetZ,b*v.offsetX+d*v.offsetZ);
    if(height(u,w)>=level)equal(Math.hypot(a,b,c,d),0);
  }
  close(flow.sampleBed(x+.3,z-.1).depth,level-height(x+.3,z-.1));
  close(flow.sampleBed(x+32,z+8).depth,level-height(x+31,z+7.75));
  deepEqual(flow.sample(x+33,z,v),v);
  deepEqual(flow.sampleBed(x,z-9),{depth:30,slopeX:0,slopeZ:0,shear:0});
});

test('a diagonal beach turns the incident stream along the continuous bed gradient',()=>{
  const flow=createCoastalFlow({...chart,height:(x,z)=>.5*(x+z)-1});
  const v=flow.sample(.5,.5,east),bed=flow.sampleBed(.5,.5);
  ok(v.currentX>.05&&v.currentZ<-.05);
  ok(Math.abs(v.currentX*bed.slopeX+v.currentZ*bed.slopeZ)<.02);
  const cross=flow.sample(.5,.5,south);
  close(v.currentX,cross.currentZ);close(v.currentZ,cross.currentX);
  ok(flow.residual<1.01e-8);
  const still=flow.sample(.5,.5,{});
  equal(Math.hypot(...Object.values(still)),0);
});

test('a turning channel produces return flow and shear without moving water through its banks',()=>{
  const channel=(x,z)=>Math.abs(z+9)<2&&x<9 || Math.abs(z)<2&&Math.abs(x)<9 ||
    Math.abs(z-9)<2&&x>-9 || Math.abs(x-7)<2&&z>=-9&&z<=0 ||
    Math.abs(x+7)<2&&z>=0&&z<=9 ? -3 : 1;
  for(const n of [24,32,64]){
    const flow=createCoastalFlow({...chart,height:channel,size:n});
    const incoming=flow.sample(-13,-9,east),outgoing=flow.sample(13,9,east);
    const back=flow.sample(0,0,east);
    ok(incoming.currentX>.3&&back.currentX<-.3);
    close(outgoing.currentX,incoming.currentX);
    close(back.offsetX,4*back.currentX);
    close(flow.sample(0,0,{currentX:-1}).currentX,-back.currentX);
    ok(flow.sampleBed(7,-7).shear>.1);
    equal(flow.sample(0,-5,east).currentX,0);
    ok(flow.sampleBed(0,-5).depth<0);
    ok(flow.residual<1.01e-8);
  }
});

test('pressure balances a disconnected pool independently of the ocean outside it',()=>{
  const height=(x,z)=>Math.hypot(x,z)<4?-2:Math.hypot(x,z)<8?3:-10;
  const flow=createCoastalFlow({...chart,height});
  for(const x of [-2,0,2])for(const z of [-2,0,2]){
    const v=flow.sample(x,z,east);
    ok(Math.hypot(v.currentX,v.currentZ)<1e-6);
  }
  ok(flow.sample(0,12,east).currentX>.5);
  ok(flow.residual<1.01e-8);
});

test('native scale descent returns to a cheaper quadrature; no bed or solver work during sampling',()=>{
  let probes=0;
  const height=(x,z)=>{probes++;return x+.37*z;};
  for(const budget of [0,1024,8192]){
    probes=0;
    const flow=createCoastalFlow({...chart,budget,height});
    equal(flow.receipt.status,'ok');
    ok(flow.receipt.scales.every(s=>s.proved===s.parts&&!s.cut));
    if(!budget)ok(flow.receipt.returned>0);
    equal(flow.probes,probes);
    ok(probes<=size*size+budget);
    if(budget)ok(probes>size*size);
    for(let i=0;i<100;i++){flow.sample(i/10,-i/10,east);flow.sampleBed(0,i/10);}
    equal(flow.probes,probes);
    const replay=createCoastalFlow({...chart,budget,height});
    deepEqual(replay.data,flow.data);
    deepEqual(replay.bathymetry,flow.bathymetry);
  }
  const rejected={descend:()=>({status:'unknown'})};
  throws(()=>createCoastalFlow({...chart,height,solver:rejected}),/unknown/);
});

test('the actual inlet has wet and dry relief and a finite response without the optional scale solver',()=>{
  const {height}=worldFrame();
  const flow=createCoastalFlow({width:320,size:48,height});
  ok(flow.residual<1.01e-8);
  ok(flow.bathymetry.some((v,i)=>i%4===0&&v<0));
  ok(flow.bathymetry.some((v,i)=>i%4===0&&v>0));
  ok(flow.bathymetry.some((v,i)=>i%4===3&&v>.1));
  ok(flow.data.every(Number.isFinite));
  equal(flow.receipt,null);
});

test('invalid area or terrain data are refused before a chart is exposed',()=>{
  for(const options of [{width:0},{length:Infinity},{size:257},{size:4.5},{level:NaN},
    {budget:-1},{height:()=>null},{height:()=>NaN}])
    throws(()=>createCoastalFlow({...chart,height:()=>-2,...options}),RangeError);
});
