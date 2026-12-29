// Independent source ownership, Snell/Fresnel and Beer-Lambert witness.
// Does not invoke the Rust geometry or transport under test; no visual claim.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const [source,layers,scene,witness]=process.argv.slice(2);assert.ok(witness,'source layers scene witness.json');
const bytes=(d,f)=>fs.readFileSync(path.join(d,f)),hash=b=>createHash('sha256').update(b).digest('hex'),read=(d,f)=>JSON.parse(bytes(d,f));
const a=read(source,'source.json'),b=read(layers,'layers.json'),r=JSON.parse(fs.readFileSync(witness));
assert.equal(b.sourceCommit,'9efc25a3a48bf8e2a0be64e68d917f93c394ef7e');assert.equal(b.sourceTree,'ade68f7e8a724044aa0ab2e32dfd5082398735fd');assert.equal(r.source,b.sourceCommit);assert.equal(r.sourceId,a.id);assert.deepEqual(a.frame,b.frame);assert.deepEqual(a.views,b.views);assert.equal(b.water.opticalAdmission,false);assert.equal(r.opticalAdmission,false);assert.equal(r.acceptedCandidatePaths,3);
for(const [dir,manifest] of [[source,a],[layers,b]])for(const [file,x] of Object.entries(manifest.hashes)){const buf=bytes(dir,file);assert.equal(buf.length,x.bytes);assert.equal(hash(buf),x.sha256,file)}
assert.equal(hash(bytes(scene,'interior.clus')),'518b52e0bd0859ac47fbaebc905873dbadb50ddf7acfc7bbf82816e376c45d32');assert.equal(hash(bytes(scene,'scene.json')),'dd6a4cd3cb4f02f15b212061189d76d4f3e940484cb8fcc25823c2302123fcdb');
const wp=bytes(layers,'water-position.f32'),wi=bytes(layers,'water-index.u32'),wo=bytes(layers,'water-owner-triangle.u32'),bp=bytes(source,'terrain-position.f32'),bi=bytes(source,'terrain-index.u32'),bo=bytes(source,'terrain-original-triangles.u32');
const point=(p,i,f)=>[0,1,2].map(k=>p.readFloatLE(12*i+4*k)-f[k]);const tri=(p,t,n,f)=>[0,1,2].map(k=>point(p,t.readUInt32LE(12*n+4*k),f));const owner=new Map();for(let i=0;i<bo.length/4;i++)owner.set(bo.readUInt32LE(i*4),i);
const sub=(x,y)=>x.map((v,k)=>v-y[k]),add=(x,y)=>x.map((v,k)=>v+y[k]),scale=(x,s)=>x.map(v=>v*s),cross=(x,y)=>[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]],dot=(x,y)=>x.reduce((s,v,k)=>s+v*y[k],0),unit=x=>scale(x,1/Math.hypot(...x));
function contains(p,[a,b,c]){const e=sub(b,a),f=sub(c,a),d=sub(p,a),n=unit(cross(e,f));assert.ok(Math.abs(dot(d,n))<1e-8,'point not on real triangle');const D=dot(e,e)*dot(f,f)-dot(e,f)**2, u=(dot(d,e)*dot(f,f)-dot(d,f)*dot(e,f))/D,v=(dot(d,f)*dot(e,e)-dot(d,e)*dot(e,f))/D;assert.ok(Math.min(u,v,1-u-v)>-1e-8,'point outside triangle');return n}
const view=a.views[0],forward=unit(sub(view.aim,view.eye)),right=unit(cross(forward,[0,1,0])),up=cross(right,forward),tan=Math.tan(view.fov*Math.PI/360);
let maxEnergy=0,maxDirection=0;const actual=[];
for(const x of r.actualRays){if(x.status!=='source-refracted-bed-candidate'){assert.ok(x.waterPrimaryM===null||x.groundPrimaryM<x.waterPrimaryM);continue;}
  const [px,py]=x.pixel,ray=unit(add(forward,add(scale(right,((px+.5)/1280*2-1)*tan*1280/720),scale(up,(1-(py+.5)/720*2)*tan))));
  const n=contains(x.entryPointM,tri(wp,wi,x.entryTriangle,[0,0,0]));assert.ok(Math.hypot(...sub(n,x.normal))<1e-10);assert.equal(wo.readUInt32LE(x.entryTriangle*4),x.entrySupportTriangle);
  assert.ok(Math.hypot(...sub(add(view.eye,scale(ray,x.waterPrimaryM)),x.entryPointM))<1e-9);assert.ok(x.waterPrimaryM<x.groundPrimaryM);
  contains(x.bedPointM,tri(bp,bi,owner.get(x.refractedBedTriangle),a.frame));
  const chord=sub(x.bedPointM,x.entryPointM),len=Math.hypot(...chord),d=unit(chord),ci=-dot(ray,n),ct=-dot(d,n),eta=1/r.ior;assert.ok(Math.abs(len-x.chordM)<1e-10);
  const tangent=add(ray,scale(n,ci)),refractedTangent=add(d,scale(n,ct));maxDirection=Math.max(maxDirection,Math.hypot(...sub(scale(tangent,eta),refractedTangent)),Math.hypot(...sub(d,x.refractedDirection)));assert.ok(maxDirection<1e-10);
  const s=(ci-r.ior*ct)/(ci+r.ior*ct),p=(r.ior*ci-ct)/(r.ior*ci+ct),F=(s*s+p*p)/2;assert.ok(Math.abs(F-x.reflected)<1e-12);assert.ok(Math.abs(ci-x.incidenceCosine)<1e-12);assert.equal(x.supportMaximumUncoveredFraction,0);assert.ok(x.supportIntervals>0);
  for(let k=0;k<3;k++){const reaches=(1-F)*Math.exp(-r.absorptionPerM[k]*len);assert.ok(Math.abs(x.reachesBed[k]-reaches)<1e-12);maxEnergy=Math.max(maxEnergy,Math.abs(x.reflected+x.absorbed[k]+x.reachesBed[k]-1));}assert.ok(maxEnergy<1e-12);actual.push({pixel:x.pixel,chordM:len,primaryDifferenceM:x.groundPrimaryM-x.waterPrimaryM,energyError:maxEnergy});
}
assert.equal(actual.length,3);assert.equal(r.actualRays.length,7);assert.ok(Math.abs(actual[0].chordM-actual[0].primaryDifferenceM)>3);
console.log(JSON.stringify({source:r.source,sourceFileHashes:Object.keys(a.hashes).length,layerFileHashes:Object.keys(b.hashes).length,actualIntersectedFacesVerified:6,actualPaths:actual,maxSnellDirectionError:maxDirection,maxEnergyError:maxEnergy,opticalAdmission:false},null,2));
