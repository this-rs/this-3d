//! CPU snapshot of actual #462 Nadir source layers from its existing producers.
//! No scene replacement, no visual claim: optical water needs transmission and
//! absorption; foliage cards need their true alpha coverage. Both stay named.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {terrainJob} from '../examples/descent/geography.js';
import {createFooting} from '../examples/descent/footing.js';
import {grid} from '../examples/descent/site.js';
import {stride} from '../presentation/planet-rings.js';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createLake,windHeightBound} from '../examples/descent/wake-surface.js';
import {bakeForest} from '../examples/descent/forest.js';
import {bakeTreeline,localStand} from '../examples/descent/treeline.js';
import {formOf,treeShape,readTrees} from '../examples/descent/timber.js';
import {bakeTwigs} from '../examples/descent/twigs.js';
const [sourceDir,outDir]=process.argv.slice(2).map(p=>path.resolve(p));
if(!sourceDir||!outDir)throw Error('Requires source fixture and output');
await fs.mkdir(outDir,{recursive:true});
const m=JSON.parse(await fs.readFile(path.join(sourceDir,'source.json'),'utf8'));
if(m.id!=='nadir/1/front/15/16383/16384/13721/waterfront/1/2/1'||m.solarHour!==12||m.solarDay!==80)throw Error('wrong source');
const hash=b=>createHash('sha256').update(b).digest('hex');
const hashes={};
async function read(name,Type){const b=await fs.readFile(path.join(sourceDir,name));if(hash(b)!==m.hashes[name]?.sha256)throw Error('source bytes differ '+name);return new Type(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));}
async function write(name,a){const b=Buffer.from(a.buffer,a.byteOffset,a.byteLength);await fs.writeFile(path.join(outDir,name),b);hashes[name]={sha256:hash(b),bytes:b.length};}
const origin=worldFrame(),sun=new Vector3(...m.sun),{data}=terrainJob('mesh',origin,sun),feet=createFooting(grid,data),height=(x,z,n)=>feet(x,z,{level:0,blend:1},n);
const positions=await read('terrain-position.f32',Float32Array),elev=await read('terrain-elevation.f32',Float32Array),indices=await read('terrain-index.u32',Uint32Array),vertexIds=await read('terrain-original-vertices.u32',Uint32Array),triangleIds=await read('terrain-original-triangles.u32',Uint32Array);
// Re-execution is the independent source oracle, not simply the archived copy.
const raw=new Uint32Array(data.annuli.length+data.coreLength);raw.set(data.annuli);raw.set(data.centers.subarray(0,data.coreLength),data.annuli.length);
if(raw.length/3!==m.terrain.sourceTriangles)throw Error('source total triangles');
for(let v=0;v<vertexIds.length;v++){const a=vertexIds[v]*stride;if(positions[3*v]!==data.vertices[a]||positions[3*v+1]!==data.vertices[a+1]||positions[3*v+2]!==data.vertices[a+2]||elev[v]!==data.vertices[a+3])throw Error('terrain vertex replay');}
for(let t=0;t<triangleIds.length;t++)for(let j=0;j<3;j++)if(raw[3*triangleIds[t]+j]!==vertexIds[indices[3*t+j]])throw Error('terrain triangle replay');
// Actual source startup: no actor/splash/rain/contact step has occurred.
const wakeSize=128,wakeSpan=9,band=4*wakeSize*wakeSize,charts=new Float32Array(3*band);
const wake=createSurfaceWake({size:wakeSize,span:wakeSpan,surfaceData:charts.subarray(0,band),rippleData:charts.subarray(band,2*band),dropData:charts.subarray(2*band),groundAt:height});
const lake=createLake(wake);lake.time=0;
if(charts.some(x=>x!==0))throw Error('not initial zero contact state');
const frame=m.frame,eye=m.views[0].eye.map((x,i)=>x+frame[i]);
// Keep the admitted wet region independent of camera-driven albedo/optics.
// A positive margin below both source altitude and tangent bed means every
// retained point stays wet throughout the actual wind packet envelope.
const margin=windHeightBound,half=128,subdivision=32;
const pos=[],normal=[],depth=[],tri=[],owner=[],seen=new Map();let support=0,discard=0,wetArea=0,maxWave=0,minDepth=Infinity;
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
function surface(x,z){const s=lake.sample(x,z),dx=x-eye[0],dz=z-eye[2],d=Math.hypot(dx,eye[1],dz),t=Math.max(0,Math.min(1,(d-42)/74)),fade=1-smooth(42,116,d),gradient=-(6*t*(1-t))/74/Math.max(d,1e-8),wave=fade*s.wave;const n=new Vector3(-fade*s.slopeX-s.wave*gradient*dx,1,-fade*s.slopeZ-s.wave*gradient*dz).normalize();if(![wave,...n].every(Number.isFinite)||Math.abs(wave)>margin+1e-8)throw Error('invalid source wave');return {wave,n};}
function blend(a,b,t){return a.map((v,i)=>v+(b[i]-v)*t);}
// Clip a linearly interpolated source support triangle, with all four
// coordinates (x,z,radial altitude,physical bed y) carried together.
function clip(poly,f){const out=[];for(let i=0;i<poly.length;i++){let a=poly[i],b=poly[(i+1)%poly.length],fa=f(a),fb=f(b);if(fa<=0)out.push(a);if((fa<0&&fb>0)||(fa>0&&fb<0)){// canonical edge interpolation, stable across opposite source winding
  if(a[0]>b[0]||(a[0]===b[0]&&a[1]>b[1])){[a,b]=[b,a];[fa,fb]=[fb,fa];}
  out.push(blend(a,b,fa/(fa-fb)));}}
 return out;}
const constraints=[p=>p[0]-frame[0]-half,p=>frame[0]-half-p[0],p=>p[1]-frame[2]-half,p=>frame[2]-half-p[1],p=>p[2]+margin,p=>p[3]+margin];
function vertex(p){const [x,z,h,bed]=p,s=surface(x,z),p3=[Math.fround(x-frame[0]),Math.fround(s.wave-frame[1]),Math.fround(z-frame[2])],key=p3.join(',');let k=seen.get(key);const waterDepth=s.wave-bed;if(waterDepth<-1e-7||h> -margin+1e-7)throw Error('dry water vertex');if(k===undefined){k=pos.length/3;seen.set(key,k);pos.push(...p3);normal.push(...s.n);depth.push(waterDepth);minDepth=Math.min(minDepth,waterDepth);maxWave=Math.max(maxWave,Math.abs(s.wave));}return k;}
function emit(p,original){for(const f of constraints){p=clip(p,f);if(p.length<3)return;}
 for(let j=1;j+1<p.length;j++){
   let a=vertex(p[0]),b=vertex(p[j]),c=vertex(p[j+1]);
   const ux=pos[3*b]-pos[3*a],uz=pos[3*b+2]-pos[3*a+2],vx=pos[3*c]-pos[3*a],vz=pos[3*c+2]-pos[3*a+2];
   const area=uz*vx-ux*vz;
   if(a===b||a===c||b===c||area===0){discard++;continue;}
   if(area<0)[b,c]=[c,b];tri.push(a,b,c);owner.push(original);wetArea+=Math.abs(area)/2;
 }}
for(let i=0;i<triangleIds.length;i++){
 const p=[0,1,2].map(j=>{const k=indices[3*i+j];return [positions[3*k],positions[3*k+2],elev[k],positions[3*k+1]];});
 if(constraints.some(f=>p.every(q=>f(q)>0)))continue;
 support++;
 // A common dyadic subdivision across every original source triangle
 // preserves each shared edge's sample points before clipping.
 const q=(j,k)=>p[0].map((v,a)=>v+(p[1][a]-v)*j/subdivision+(p[2][a]-v)*k/subdivision);
 for(let j=0;j<subdivision;j++)for(let k=0;k<subdivision-j;k++){
   const a=q(j,k),b=q(j+1,k),c=q(j,k+1);emit([a,b,c],triangleIds[i]);
   if(j+k+1<subdivision)emit([b,q(j+1,k+1),c],triangleIds[i]);
 }
}
if(!tri.length)throw Error('empty wet interface');
await write('water-position.f32',Float32Array.from(pos));await write('water-normal.f32',Float32Array.from(normal));await write('water-depth.f32',Float32Array.from(depth));await write('water-index.u32',Uint32Array.from(tri));await write('water-owner-triangle.u32',Uint32Array.from(owner));
// Real vegetation placement: use the actual far stand promotion callback,
// not an independent sampler or an arbitrary model/pose on the landscape.
const near=bakeForest(height,sun,origin),far=bakeTreeline(data,sun,origin,height);
let query;
const promotion=localStand(far.all,{origin,attachTreeline(show,find){query=find;}},far.grid);
if(!query)throw Error('missing source promotion query');
const roots=[],farSource=new Map();for(let i=0;i<far.all.length;i+=8)farSource.set(far.all.subarray(i,i+4).join(','),i/8);
const rootIds=[],rootForms=[];
query(frame[0],frame[2],half,record=>{const i=farSource.get(record.subarray(0,4).join(','));if(i===undefined)throw Error('unowned promoted root');roots.push(...record);rootIds.push(i);rootForms.push(formOf(record,0));});
if(!rootIds.length||new Set(rootIds).size!==rootIds.length)throw Error('invalid promoted roots');
const nearIds=[];for(let i=0;i<near.packed.length;i+=16)if(Math.hypot(near.packed[i]-frame[0],near.packed[i+2]-frame[2])<half)nearIds.push(i/16);
await write('far-root-records.f32',Float32Array.from(roots));await write('far-source-root.u32',Uint32Array.from(rootIds));await write('far-source-form.u32',Uint32Array.from(rootForms));await write('far-stand.f32',far.all);
const bytes=await fs.readFile(new URL('../examples/descent/materials/trees.bin',import.meta.url));const trees=readTrees(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
const forms=[...new Set(rootForms)].sort((a,b)=>a-b),modelReceipts=[];
for(const form of forms){const g=treeShape(trees,form,3),a=g.attributes;
  // Export exact source packed mesh attributes, including coverage UVs;
  // cards are not admitted as opaque triangles in native rendering.
  const prefix='tree-form-'+form+'-';
  await write(prefix+'foot.u16',a.position.data.array);await write(prefix+'part.u16',a.part.array);await write(prefix+'local.i16',a.local.array);await write(prefix+'leaf.u8',a.leaf.array);await write(prefix+'index.u32',Uint32Array.from(g.index.array));
  modelReceipts.push({form,family:trees[form].family,height:trees[form].height,size:trees[form].size,woodTriangles:g.userData.wood/3,allTriangles:g.index.count/3});
}
const twig=bakeTwigs();await write('source-twig-alpha.rgba',twig.pixels);
const manifest={schema:'nadir-world-layers/1',sourceCommit:'9efc25a3a48bf8e2a0be64e68d917f93c394ef7e',sourceTree:'ade68f7e8a724044aa0ab2e32dfd5082398735fd',id:m.id,frame,sun:m.sun,views:m.views,water:{scope:'actual wet support of source static terrain; conservative all-wave wet subset; initial unstepped contact state, no shoreline solve or foam',timeSeconds:0,wakeSize,wakeSpan,margin,halfWidth:half,subdivision,supportTriangles:support,triangles:tri.length/3,vertices:pos.length/3,discardedZeroArea:discard,wetAreaM2:wetArea,maxWaveM:maxWave,minDepthM:minDepth,sourceMaterial:{ior:1.333,absorptionPerM:[.36,.096,.112],deepLinear:[.0026,.051,.072],provenance:'shaders.js inlet(): original Fresnel, two optical paths, source mirror and refraction required'},opticalAdmission:false},vegetation:{nearTotal:near.packed.length/16,nearWithin:nearIds.length,farTotal:far.all.length/8,promotedWithin:rootIds.length,promotionRangeSquared:promotion.range.toArray(),actualSourceTreeBinSha256:hash(bytes),forms:modelReceipts,alphaAtlas:{width:320,height:768,layers:3,format:'RGBA8',provenance:'actual bakeTwigs()'},nativeOpaqueAdmission:false,scope:'actual far promotion records and genuine grown source mesh/alpha. Source coverage, branch clearance and transmission must be decoded before native foliage; no arbitrary substitute trees'},hashes};
await fs.writeFile(path.join(outDir,'layers.json'),JSON.stringify(manifest,null,2));
console.log(JSON.stringify({id:m.id,water:manifest.water,vegetation:manifest.vegetation},null,2));
