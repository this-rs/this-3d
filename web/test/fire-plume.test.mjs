import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createPlume} from '../presentation/fire-plume.js';

test('the RGBA volume is stable while paused and rejects invalid timestamps',()=>{
  const plume=createPlume(),{nx,ny,nz,data}=plume;
  ok(data instanceof Uint8Array);
  equal(data.length,4*nx*ny*nz);
  equal(plume.advance(1.75),true);
  const saved=data.slice();
  equal(plume.advance(1.75),false);
  for(const time of [-1,NaN,Infinity,Number.MAX_VALUE])throws(()=>plume.advance(time),RangeError);
  equal(plume.data,data);
  deepEqual(data,saved);
});

test('different frame rates and bounded seeks reconstruct the same interpolated volume',()=>{
  const stepped=createPlume(),seek=createPlume();
  const t=2.375+1/96;
  for(let i=0;i<120;i++)stepped.advance(i/60);
  stepped.advance(t);
  seek.advance(t);
  deepEqual(stepped.data,seek.data);
  seek.advance(1e8);
  seek.advance(t);
  deepEqual(stepped.data,seek.data);
  const before=stepped.data.slice();
  stepped.advance(t+1/96);
  ok(before.some((b,i)=>stepped.data[i]!==b),'subframes are interpolated');
});

test('heat moves up, thins and leaves a longer-lived wake in cross currents',()=>{
  const plume=createPlume(),{nx,ny,nz,data}=plume;
  plume.advance(1.75);
  const before=data.slice();
  plume.advance(1.75+1/24);
  let fixed=0,rising=0,falling=0;
  let minX=128,maxX=128,minZ=128,maxZ=128;
  const peaks=new Uint8Array(ny),wake=new Uint8Array(ny);
  for(let z=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
    const i=4*(x+y*nx+z*nx*ny);
    peaks[y]=Math.max(peaks[y],data[i]);
    wake[y]=Math.max(wake[y],data[i+3]);
    if(data[i]>100){
      minX=Math.min(minX,data[i+1]);
      maxX=Math.max(maxX,data[i+1]);
      minZ=Math.min(minZ,data[i+2]);
      maxZ=Math.max(maxZ,data[i+2]);
    }
    if(y>=3&&y<ny-1){
      fixed+=Math.abs(before[i]-data[i]);
      rising+=Math.abs(before[i]-data[i+4*nx]);
      falling+=Math.abs(before[i]-data[i-4*nx]);
    }
  }
  ok(minX<96&&maxX>160&&minZ<96&&maxZ>160);
  ok(rising<.6*fixed&&rising<falling);
  ok(peaks[0]>180&&peaks[0]>peaks[12]&&peaks[12]>peaks[23]&&peaks[23]>25);
  ok(wake[23]>peaks[23]&&peaks[ny-1]===0);
});

test('fixed steps reuse the upload buffer',t=>{
  const plume=createPlume(),{data}=plume;
  const timings=[];
  for(let n=0;n<64;n++){
    const start=performance.now();
    plume.advance(n/24);
    if(n>=4)timings.push(performance.now()-start);
    equal(plume.data,data);
  }
  // Shared runners vary in speed. Report timings without a wall-clock assertion.
  timings.sort((a,b)=>a-b);
  t.diagnostic(`24 Hz plume update p50 ${timings[29].toFixed(2)} ms, p95 ${timings[56].toFixed(2)} ms`);
});
