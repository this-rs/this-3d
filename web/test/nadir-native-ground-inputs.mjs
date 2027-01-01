//! CPU inputs from actual Nadir source terrain and material producers.
//! A static physical material adapter, not complete shader pixel equivalence.
import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const [repo,source,dir]=process.argv.slice(2);
if(!dir)throw Error('usage: historical-worktree native-source ground-inputs');
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
const sourceCommit=git('rev-parse','HEAD');
if(sourceCommit!=='45babd877bfb75e78e9b24eb3e2cb50882bf20fd'||git('status','--porcelain','--','web'))
  throw Error('Expected the clean #476 web source');
const load=file=>import(pathToFileURL(path.resolve(repo,'web',file)));
const {worldFrame}=await load('examples/descent/world.js');
const {groundMix}=await load('examples/descent/ground-form.js');
const {substrate,trailMask,bedding}=await load('examples/descent/soil.js');
const {lakeWind}=await load('examples/descent/lake-wind.js');
const {depositChart}=await load('examples/descent/sediment.js');
const {surfaceMaterials}=await load('src/material-impact.js');
await fs.mkdir(dir,{recursive:true});
const m=JSON.parse(await fs.readFile(path.join(source,'source.json'),'utf8')),origin=worldFrame(),f=m.frame,half=128,size=1024,step=2*half/size;
const hashes={},hash=b=>createHash('sha256').update(b).digest('hex');
async function read(name,T){const bytes=await fs.readFile(path.join(source,name));if(hash(bytes)!==m.hashes[name].sha256)throw Error('wrong source '+name);return new T(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));}
async function write(name,a){const b=Buffer.from(a.buffer,a.byteOffset,a.byteLength);await fs.writeFile(path.join(dir,name),b);hashes[name]={bytes:b.length,sha256:hash(b)};}
const [p,n,h,t]=await Promise.all([read('terrain-position.f32',Float32Array),read('terrain-normal.f32',Float32Array),read('terrain-elevation.f32',Float32Array),read('terrain-index.u32',Uint32Array)]),weights=new Float32Array(size*size*6),covered=new Uint8Array(size*size);let sourceTriangles=0;
const minX=f[0]-half,maxZ=f[2]+half;
for(let r=0;r<t.length;r+=3){const ids=t.subarray(r,r+3),xs=Array.from(ids,k=>p[3*k]),zs=Array.from(ids,k=>p[3*k+2]);const left=Math.max(0,Math.ceil((Math.min(...xs)-minX)/step-.5)),right=Math.min(size-1,Math.floor((Math.max(...xs)-minX)/step-.5)),top=Math.max(0,Math.ceil((maxZ-Math.max(...zs))/step-.5)),bottom=Math.min(size-1,Math.floor((maxZ-Math.min(...zs))/step-.5));if(left>right||top>bottom)continue;sourceTriangles++;const ax=xs[1]-xs[0],az=zs[1]-zs[0],bx=xs[2]-xs[0],bz=zs[2]-zs[0],det=ax*bz-az*bx;if(!det)throw Error('degenerate terrain');
 for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){const x=minX+(i+.5)*step,z=maxZ-(j+.5)*step,dx=x-xs[0],dz=z-zs[0],u=(dx*bz-dz*bx)/det,v=(ax*dz-az*dx)/det,w=1-u-v;if(Math.min(u,v,w)<-1e-8)continue;const at=j*size+i;if(covered[at])continue;const altitude=w*h[ids[0]]+u*h[ids[1]]+v*h[ids[2]],normal=[0,1,2].map(k=>w*n[3*ids[0]+k]+u*n[3*ids[1]+k]+v*n[3*ids[2]+k]),up=normal[1]/Math.hypot(...normal),g=groundMix(origin,x,z,altitude,up);if(![g.rock,g.earth,g.sand,g.grass,g.snow,altitude,up].every(Number.isFinite)||g.snow>1e-6||Math.abs(g.rock+g.earth+g.sand+g.grass-1)>1e-6)throw Error('outside dry material scope');weights.set([g.rock,g.earth,g.sand,g.grass,altitude,up],6*at);covered[at]=1;}}
const count=covered.reduce((a,b)=>a+b,0);if(count!==size*size)throw Error('unowned source texels '+count);
await write('terrain-material-inputs.f32',weights);
for(const [name,map] of [['substrate',substrate(0)],['path',trailMask(true,0)],['bedding',bedding(0)],['wind',lakeWind(0)]])await write(name+'.rgba',map.image.data);
const chart=depositChart(origin),json={schema:'nadir-ground-material-input/1',sourceCommit,frame:f,views:m.views,id:m.id,size,half,step,covered:count,sourceTriangles,depositCell:Array.from(chart.depositCell.value),depositOffset:Array.from(chart.depositOffset.value),depositFrame:Array.from(chart.depositFrame.value),roughness:Object.fromEntries(Object.entries(surfaceMaterials).map(([k,v])=>[k,v.roughness])),hashes};await fs.writeFile(path.join(dir,'inputs.json'),JSON.stringify(json,null,2));console.log(JSON.stringify(json));
