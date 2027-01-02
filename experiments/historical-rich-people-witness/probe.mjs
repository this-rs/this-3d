// Public-source historical lead diagnostic. Never grants Iris identity or render authority.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const [out,reader]=process.argv.slice(2);
assert(out&&reader);
const orig=fs.readFileSync(path.join(out,'lead.glb'));
const expected='3ee36247f888d77cf13755b9e54ee72bf021581322097d54137f4b2cfd6ac5d6';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const {bakeFace}=await import(pathToFileURL(path.join(reader,'web/examples/descent/prepare/lead-thickness.mjs')));
const three=await import(pathToFileURL(path.join(reader,'web/node_modules/three/build/three.module.js')));
const b=Buffer.from(bakeFace(new Uint8Array(orig),three));fs.writeFileSync(path.join(out,'lead-baked.glb'),b);
function glb(x){
 assert(x.length>=28&&x.readUInt32LE(0)===0x46546c67&&x.readUInt32LE(4)===2&&x.readUInt32LE(8)===x.length);
 const n=x.readUInt32LE(12);assert(x.readUInt32LE(16)===0x4e4f534a&&n<=x.length-28);
 const g=JSON.parse(x.subarray(20,20+n));assert(x.readUInt32LE(24+n)===0x004e4942);
 return {g,data:x.subarray(28+n)};
}
const {g,data}=glb(b);
const buf=i=>{const v=g.bufferViews[i];assert(v.buffer===0);return data.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength)};
const width={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const count={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
function accessor(i){
 const a=g.accessors[i],v=g.bufferViews[a.bufferView]; assert(a&&v&&!a.sparse&&width[a.componentType]&&count[a.type]);
 const bytes=buf(a.bufferView),w=width[a.componentType],k=count[a.type],stride=v.byteStride||w*k,offset=a.byteOffset||0;
 assert(offset+Math.max(0,a.count-1)*stride+w*k<=bytes.length);
 const get=(j,c)=>{const p=offset+j*stride+c*w;let n=a.componentType===5126?bytes.readFloatLE(p):a.componentType===5125?bytes.readUInt32LE(p):a.componentType===5123?bytes.readUInt16LE(p):a.componentType===5122?bytes.readInt16LE(p):a.componentType===5121?bytes.readUInt8(p):bytes.readInt8(p);if(a.normalized&&a.componentType!==5126)n/=a.componentType===5120?127:a.componentType===5121?255:a.componentType===5122?32767:65535;return n};
 return {a,bytes,w,k,stride,offset,get};
}
const mat=id=>g.materials[id]?.name;
const body=g.meshes[g.nodes.find(n=>n.name==='body').mesh].primitives;
const all=g.meshes.flatMap(m=>m.primitives),face=all.find(p=>mat(p.material)==='face'),mouth=all.find(p=>mat(p.material)==='mouth');
let nad=fs.readFileSync(path.join(out,'lead.anatomy.bin'));assert.equal(nad.toString('ascii',0,4),'NAD1');
const hlen=nad.readUInt32LE(4),meta=JSON.parse(nad.subarray(8,8+hlen)),start=8+hlen;
assert(meta.vertices.length===body.length&&meta.contactPoints>0&&meta.liveBytes>0);
assert.equal(nad.toString('ascii',start,start+4),'PTV1');
let fnv=2166136261;
for(let i=0;i<body.length;i++){
 const a=accessor(body[i].attributes.POSITION);assert.equal(a.a.componentType,5126);assert.equal(a.stride,12);assert.equal(a.a.count,meta.vertices[i]);
 for(const x of a.bytes.subarray(a.offset,a.offset+a.a.count*12))fnv=Math.imul(fnv^x,16777619)>>>0;
}
assert.equal(fnv,meta.positionHash);
const pad=(meta.liveBytes+3)&~3, contactBase=start+pad+8*meta.vertices.reduce((x,y)=>x+y,0);
assert.equal(nad.length,contactBase+8*meta.contactPoints);
for(let i=contactBase;i<nad.length;i+=8){assert(Math.max(...nad.subarray(i,i+4))<53);assert.equal([...nad.subarray(i+4,i+8)].reduce((a,c)=>a+c,0),255)}
function dims(i){
 const img=g.images[g.textures[i].source],x=buf(img.bufferView);
 if(x[0]===137&&x.toString('ascii',1,4)==='PNG')return [x.readUInt32BE(16),x.readUInt32BE(20)];
 assert(x[0]===255&&x[1]===216);let p=2;
 while(p+4<x.length){if(x[p++]!==255)throw Error('JPEG marker');while(x[p]===255)p++;const m=x[p++],len=x.readUInt16BE(p);if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(m))return [x.readUInt16BE(p+5),x.readUInt16BE(p+3)];assert(len>=2);p+=len}
 throw Error('JPEG dimensions');
}
const maps={};
for(const name of ['face','head','body']){const m=g.materials.find(m=>m.name===name);maps[name]={colour:dims(m.pbrMetallicRoughness.baseColorTexture.index),normal:dims(m.normalTexture.index)};}
const floor={faceMaps:Object.values(maps.face).every(d=>Math.min(...d)>=2048),headMaps:Object.values(maps.head).every(d=>Math.min(...d)>=1024),bodyMaps:Object.values(maps.body).every(d=>Math.min(...d)>=2048),skinPath:Number.isInteger(face.attributes._SKINPATH),dental:Number.isInteger(mouth.attributes._DENTAL),live:Number.isInteger(g.extras?.this?.live),tissue:Number.isInteger(g.extras?.this?.tissue),strictV55Format:b.length<=32*1024*1024&&g.buffers.length===1&&g.buffers[0].uri===undefined&&g.images.every(i=>i.uri===undefined&&Number.isInteger(i.bufferView))&&g.skins.some(s=>s.joints.length===53)&&g.meshes.some(m=>m.extras?.this?.meches?.length)&&g.animations.some(c=>c.name==='rest')};
// Positive contact diagnostic only: same indexed triangles, bounded sample of potentially penetrating edges.
// Nearest-vertex sidedness is a screen, never a proof of clearance.
const pBody=body.find(p=>mat(p.material)==='body');
function geometry(p){const a=accessor(p.attributes.POSITION),n=accessor(p.attributes.NORMAL),i=accessor(p.indices);return {p:Array.from({length:a.a.count},(_,j)=>[a.get(j,0),a.get(j,1),a.get(j,2)]),n:Array.from({length:n.a.count},(_,j)=>[n.get(j,0),n.get(j,1),n.get(j,2)]),tri:Array.from({length:i.a.count/3},(_,j)=>[i.get(j*3,0),i.get(j*3+1,0),i.get(j*3+2,0)])}}
const B=geometry(pBody),cell=.02,key=(x,y,z)=>x+','+y+','+z,coord=p=>p.map(x=>Math.floor(x/cell));const vg=new Map(),tg=new Map();
const insert=(m,k,i)=>{let a=m.get(k);if(!a)m.set(k,a=[]);a.push(i)};
for(let i=0;i<B.p.length;i++)insert(vg,key(...coord(B.p[i])),i);
function cells(lo,hi,visit){const a=coord(lo),b=coord(hi);for(let x=a[0];x<=b[0];x++)for(let y=a[1];y<=b[1];y++)for(let z=a[2];z<=b[2];z++)visit(key(x,y,z))}
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
for(let i=0;i<B.tri.length;i++){const t=B.tri[i].map(j=>B.p[j]),lo=[0,1,2].map(k=>Math.min(...t.map(p=>p[k]))),hi=[0,1,2].map(k=>Math.max(...t.map(p=>p[k])));cells(lo,hi,k=>insert(tg,k,i))}
function hit(a,b,t){const D=sub(b,a),U=sub(t[1],t[0]),V=sub(t[2],t[0]),Q=cross(D,V),d=dot(U,Q);if(Math.abs(d)<1e-14)return false;const S=sub(a,t[0]),u=dot(S,Q)/d,Z=cross(S,U),v=dot(Z,D)/d,r=dot(Z,V)/d;return u>1e-8&&v>1e-8&&u+v<1-1e-8&&r>1e-6&&r<1-1e-6}
const diagnostics=[];
for(const p of body.filter(p=>p!==pBody)){
 const G=geometry(p),screen=new Set();
 for(let i=0;i<G.p.length;i++){
   const q=G.p[i];let best=.012*.012,j=-1;
   cells(q.map(v=>v-.012),q.map(v=>v+.012),k=>{for(const t of vg.get(k)||[]){const d=sub(q,B.p[t]),d2=dot(d,d);if(d2<best){best=d2;j=t}}});
   if(j>=0&&dot(sub(q,B.p[j]),B.n[j])<-.0005)screen.add(i);
 }
 const edges=new Map();
 for(const t of G.tri)for(let k=0;k<3;k++){const a=t[k],b=t[(k+1)%3];if(!screen.has(a)&&!screen.has(b))continue;edges.set(Math.min(a,b)+','+Math.max(a,b),[a,b]);}
 let checked=0,positive=0;const witnesses=[];
 for(const [a,b] of edges.values()){
  if(checked>=5000)break;checked++;
  const u=G.p[a],v=G.p[b],ids=new Set();
  cells(u.map((x,k)=>Math.min(x,v[k])),u.map((x,k)=>Math.max(x,v[k])),k=>{for(const i of tg.get(k)||[])ids.add(i)});
  const tri=[...ids].find(i=>hit(u,v,B.tri[i].map(j=>B.p[j])));
  if(tri!==undefined){positive++;if(witnesses.length<3)witnesses.push({edge:[a,b],bodyTriangle:tri})}
 }
 diagnostics.push({material:mat(p.material),screenVertices:screen.size,checked,positive,witnesses,exhaustive:false});
}
const receipt={source:'public historic fiche and native recipe',originalGeneratedSha:hash(orig),bakedGeneratedSha:hash(b),knownV55Sha:expected,sameV55Bytes:hash(b)===expected,maps,floor,nad:{positionHash:fnv,contactPoints:meta.contactPoints,ptv:true},contactDiagnostics:diagnostics,completeContactClearanceProven:false,irisPublicationAdmitted:false,why:'Source reconstruction is diagnostic; exact identity and complete owned posed-contact/renderer qualification are separate.'};
fs.writeFileSync(path.join(out,'reconstruction-gate.json'),JSON.stringify(receipt,null,2));console.log('RICH_RECONSTRUCTION_RECEIPT '+JSON.stringify(receipt));
