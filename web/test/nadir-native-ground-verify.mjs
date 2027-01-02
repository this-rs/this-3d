// Independent CPU receipt for the static Nadir terrain material witness.
// This reads documented CLUS/PICS records, not the Rust cooker or its receipt.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const [source,base,candidate,inputs]=process.argv.slice(2);
assert.ok(inputs,'usage: native-source base-scene candidate-scene ground-inputs');
const bytes=(dir,file)=>fs.readFileSync(path.join(dir,file));
const hash=b=>createHash('sha256').update(b).digest('hex');
const json=(dir,file)=>JSON.parse(bytes(dir,file));
const origin=json(source,'source.json'),receipt=json(base,'receipt.json'),scene=json(base,'scene.json');
for(const [name,expected] of Object.entries(origin.hashes)){const data=bytes(source,name);assert.equal(data.length,expected.bytes);assert.equal(hash(data),expected.sha256);}
assert.equal(origin.terrain.independentSourceTriangles,396882);assert.equal(origin.terrain.independentSelectedTriangles,159901);
assert.equal(origin.terrain.staticFloorTriangles,3);assert.ok(origin.terrain.staticMaxUnderfloorMm<-110);
assert.equal(origin.district.sourceBuildings,61);assert.equal(origin.district.omitted,'7398:8114');
assert.equal(receipt.interior.triangles,109447);assert.equal(receipt.district.triangles,19016);assert.equal(receipt.terrain.triangles,159901);
// Independent actual CLUS level-zero count; header word 13 is only given input.
for(const [name,expected] of [['interior',109447],['district',19016],['terrain',159901]]){
  const b=bytes(base,name+'.clus'),u=i=>b.readUInt32LE(4*i);
  assert.equal(b.toString('ascii',0,4),'CLUS');assert.equal(u(1),3);assert.equal(u(13),expected);
  let finest=0;for(let i=0;i<u(5);i++){const at=u(4)+20*i;if(((u(at+14)>>>16)&31)===0)finest+=(u(at+12)&127)+1;}
  assert.equal(finest,expected,name+' actual level-zero count');assert.equal(receipt[name].given,expected);assert.equal(receipt[name].triangles,finest);
}
assert.ok(receipt.interiorMirrorErrorMm<.001);assert.equal(scene.things.length,3);assert.equal(scene.lamps.length,2);
assert.equal(scene.views.length,16);assert.ok(scene.views.every(v=>v.bounced&&v.shadow&&v.reflections));
const roundRust=x=>Math.sign(x)*Math.floor(Math.abs(x)+.5);
const f32=Math.fround;
const canonical=t=>[0,1,2].map(k=>[t[k],t[(k+1)%3],t[(k+2)%3]].map(v=>v.join(',')).join(';')).sort()[0];
const increment=(m,k)=>m.set(k,(m.get(k)||0)+1);
function sameCount(a,b){assert.equal(a.size,b.size);for(const [k,n] of a)assert.equal(b.get(k),n,`oriented triangle ${k}`)}
function unpack(dir){
  const b=bytes(dir,'terrain.clus');assert.equal(b.subarray(0,4).toString(),'CLUS');
  const u=i=>b.readUInt32LE(4*i), s=i=>b.readInt32LE(4*i), fl=i=>b.readFloatLE(4*i);
  assert.equal(u(1),3);const step=fl(8),uvstep=fl(10),triangles=new Map(),painted=new Map(),count=[0,0];let uvError=0;
  for(let n=0;n<u(5);n++){
    const c=u(4)+20*n,tag=u(c+14);if(((tag>>>16)&31)!==0)continue;
    const mat=tag&65535,how=u(c+12),nt=(how&127)+1,nv=((how>>>7)&127)+1;
    assert.ok(mat<2);const bits=[14,19,24].map(k=>(how>>>k)&31),stride=bits.reduce((a,b)=>a+b)>48?8:((how>>>29)&1)?4:2;
    const at=u(6)+u(c+7);const low=[0,1,2].map(k=>Math.round(f32(f32(fl(c+k)-fl(c+4+k))/step)));
    const uvlow=[s(c+16),s(c+17)],uvscale=uvstep*2**((tag>>>21)&15);const v=[],uv=[];
    for(let i=0;i<nv;i++){
      const p=at+stride*i,p0=u(p),p1=u(p+1);let spot=BigInt(p0)|(BigInt(p1&(stride>=4?65535:3))<<32n);
      if(stride===8)spot|=BigInt(u(p+4))<<48n;
      v.push(bits.map((n,k)=>{const a=Number(spot&((1n<<BigInt(n))-1n));spot>>=BigInt(n);return low[k]+a}));
      if(stride>=4){const p2=u(p+2),p3=u(p+3);uv.push([(uvlow[0]+((p2>>>22)|((p3&127)<<10)))*uvscale,(uvlow[1]+((p3>>>7)&131071))*uvscale])}else uv.push([0,0]);
    }
    const first=at+Math.ceil(nv*stride/4)*4;
    for(let i=0;i<nt;i++){
      const w=u(first+i),ids=[0,8,16].map(k=>(w>>>k)&255);assert.ok(Math.max(...ids)<nv);
      const t=ids.map(i=>v[i]),key=canonical(t);increment(triangles,key);count[mat]++;
      if(mat===1){const tex=ids.map(i=>uv[i]);for(let k=0;k<3;k++)uvError=Math.max(uvError,Math.abs(tex[k][0]-(t[k][0]*step+128)/256),Math.abs(tex[k][1]-(128-t[k][2]*step)/256));painted.set(key,tex)}
    }
  }
  return {step,triangles,painted,count,uvError,sourceCount:u(13)};
}
const a=unpack(base),b=unpack(candidate);assert.equal(a.step,b.step);assert.equal(a.sourceCount,159901);assert.equal(b.sourceCount,159901);sameCount(a.triangles,b.triangles);assert.equal(a.triangles.size,159901);assert.deepEqual(a.count,[159901,0]);assert.deepEqual(b.count,[159298,603]);assert.ok(b.uvError<=1/16384+a.step/256);
const m=origin,pos=bytes(source,'terrain-position.f32'),index=bytes(source,'terrain-index.u32'),owners=bytes(source,'terrain-original-triangles.u32');
const q=Array.from({length:pos.length/12},(_,i)=>[0,1,2].map(k=>roundRust(f32(f32(pos.readFloatLE(12*i+4*k)-m.frame[k])/a.step))));
const sourceKeys=new Map(),rays={};for(let i=0;i<index.length/12;i++){
  const t=[0,1,2].map(k=>q[index.readUInt32LE(12*i+4*k)]),key=canonical(t);increment(sourceKeys,key);
  if([142397,142390,142512,142504].includes(i)){assert.ok(b.painted.has(key));rays[i]={sourceTriangle:owners.readUInt32LE(4*i),uv:b.painted.get(key)}}
}sameCount(sourceKeys,a.triangles);
for(const file of ['interior.clus','interior.pics','district.clus','district.pics'])assert.equal(hash(bytes(base,file)),hash(bytes(candidate,file)));
const sc0=json(base,'scene.json'),sc1=json(candidate,'scene.json');assert.deepEqual(sc1.pictures,[...sc0.pictures,'terrain.pics']);assert.deepEqual(sc1.matters.slice(0,-1),sc0.matters);assert.equal(sc1.matters.at(-1).picture,15);assert.deepEqual({...sc1,pictures:sc0.pictures,matters:sc0.matters},sc0);
const p=bytes(candidate,'terrain.pics'),u=i=>p.readUInt32LE(i*4);assert.equal(p.subarray(0,4).toString(),'PICS');assert.deepEqual([u(1),u(2),u(3),u(8),u(9),u(10),u(11)],[1,1,86,1024,1024,0,10]);const ranges=Array.from({length:86},(_,i)=>{const from=u(u(4)+2*i)*4,n=u(u(4)+2*i+1);assert.ok(from>=(u(4)+172)*4&&n>0&&from+n<=p.length);return [from,from+n]}).sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)assert.ok(ranges[i-1][1]<=ranges[i][0]);
// Compare against the independently archived #474 inputs. A receipt generated
// alongside a modified field could otherwise authenticate its own mutation.
const raw=json(inputs,'inputs.json');
assert.equal(raw.sourceCommit,'45babd877bfb75e78e9b24eb3e2cb50882bf20fd');
assert.equal(raw.id,origin.id);
assert.deepEqual(raw.frame,origin.frame);
assert.deepEqual(raw.views,origin.views);
const pinned={
  'terrain-material-inputs.f32':'926c3a651beba650cbc17aa4e1c87e9e8c4343551bf057ae0da7ac41e98bd20b',
  'substrate.rgba':'98f8f25cbc631feb2ce3276fea9cd94865b32de6a0e52e28d9af006abcdd8976',
  'path.rgba':'eed0575d13b44e65afce8c1b9debb007d389bc69dce6cda6a484002dab089223',
  'bedding.rgba':'5b1c7b3c85d93f997ad9153861cdda73e94ca5cd5de21fcac35442b3935fcf70',
  'wind.rgba':'8bdffb1878d3f4989c1e2ca023ef4d01c202c8a0fff59d53a719759b28837d17'
};
assert.deepEqual(Object.keys(raw.hashes).sort(),Object.keys(pinned).sort());
for(const [file,expected] of Object.entries(pinned)){
  const b=bytes(inputs,file);
  assert.equal(b.length,raw.hashes[file].bytes);
  assert.equal(raw.hashes[file].sha256,expected,file);
  assert.equal(hash(b),expected,file);
}
const w=bytes(inputs,'terrain-material-inputs.f32'),rgb=bytes(candidate,'terrain-color.rgb'),norm=bytes(candidate,'terrain-bumps.rgb'),grain=bytes(candidate,'terrain-grain.rgb');assert.equal(w.length,1024**2*24);assert.equal(rgb.length,1024**2*3);assert.equal(rgb.length,norm.length);assert.equal(rgb.length,grain.length);let rgbMin=[255,255,255],rgbMax=[0,0,0],roughMin=255,roughMax=0;
for(let i=0;i<1024**2;i++){
  const fractions=[0,1,2,3].map(k=>w.readFloatLE(i*24+4*k));assert.ok(fractions.every(v=>Number.isFinite(v)&&v>=0));assert.ok(Math.abs(fractions.reduce((a,b)=>a+b)-1)<1e-5);
  const rough=fractions.reduce((sum,v,j)=>sum+v*[.67,.88,.79,.82][j],0);const n=Array.from(norm.subarray(3*i,3*i+3),x=>x/127.5-1);assert.ok(Math.abs(Math.hypot(...n)-1)<=.007&&n[2]>=0);
  assert.equal(grain[i*3],255);assert.equal(grain[i*3+2],0);assert.ok(Math.abs(grain[i*3+1]/255-rough)<=.5/255+1e-6);roughMin=Math.min(roughMin,grain[i*3+1]);roughMax=Math.max(roughMax,grain[i*3+1]);for(let k=0;k<3;k++){rgbMin[k]=Math.min(rgbMin[k],rgb[i*3+k]);rgbMax[k]=Math.max(rgbMax[k],rgb[i*3+k])}
}
// The default scene must be cooked before enabling float_roundtrip on the
// material pass. Comparing only to a newly generated base misses that drift.
const outputs={
  'scene.json':'9f994d6c1a145158c41ad733499f50c177c0867651de5c7c6f67cc05aa32848f',
  'terrain.clus':'2bd21f7b3c19956c1eb06632516aa2ca8267d4a964beead605cef21422f22362',
  'terrain.pics':'2994244ee45c6ae168fa6edd250e541c450d70b7ce5437df127a7c1c061617f8'
};
for(const [file,expected] of Object.entries(outputs))assert.equal(hash(bytes(candidate,file)),expected,file);
console.log(JSON.stringify({outputs,sourceCommit:raw.sourceCommit,orientedTriangles:a.triangles.size,gridM:a.step,materialCounts:b.count,uvMetricErrorMm:b.uvError*256*1000,rayTriangles:rays,cameraAndLampsExact:true,interiorAndDistrictBytesExact:true,picsPages:86,picsNonOverlapping:true,rgbMin,rgbMax,roughnessBytes:[roughMin,roughMax],waterAndFoliageAdmission:false},null,2));
