// Native source → decoded CLUS0 masonry boundary/projection witness.
// Usage: node masonry-detail-reception.mjs <old-proof-root> <new-proof-root>
// Both roots must be the same explicit C-material profile, only face detail differs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [base,next,...extra]=process.argv.slice(2);
assert(base&&next&&base!==next&&!extra.length);
const read=(r,n)=>fs.readFileSync(path.join(r,'cooked',n)),json=(r,n)=>JSON.parse(read(r,n));
const sha=b=>createHash('sha256').update(b).digest('hex');
const grid=2**-14, f32=Math.fround, round=x=>Math.sign(x)*Math.floor(Math.abs(x)+.5);
const pt=p=>p.join(','),canon=t=>[0,1,2].map(k=>[t[k],t[(k+1)%3],t[(k+2)%3]].map(pt).join('|')).sort()[0];
const add=(m,k,n=1)=>m.set(k,(m.get(k)??0)+n);
const bag=tris=>{const out=new Map;for(const {slot,t} of tris)add(out,slot+':'+canon(t));return out;};
function getGlb(r,name){
 const b=read(r,name);assert.equal(b.toString('ascii',0,4),'glTF');assert.equal(b.readUInt32LE(4),2);
 const size=b.readUInt32LE(12),doc=JSON.parse(b.toString('utf8',20,20+size)),bin=b.subarray(28+size);
 const access=i=>{const a=doc.accessors[i],v=doc.bufferViews[a.bufferView];assert(v.buffer===0&&v.byteStride===undefined&&!a.sparse);const start=(v.byteOffset??0)+(a.byteOffset??0);const n={5126:4,5125:4,5123:2}[a.componentType];assert(n);const k={SCALAR:1,VEC3:3}[a.type];assert(k);return {a,off:start,n,k};};
 const slots=new Set(doc.materials.flatMap((m,i)=>m.extras?.surface==='cut stone'?[i]:[])),tris=[];
 for(const node of doc.nodes){
  if(node.mesh===undefined)continue;
  for(const p of doc.meshes[node.mesh].primitives){
   if(!slots.has(p.material))continue;
   assert(node.matrix===undefined&&(!node.rotation||node.rotation.every((v,k)=>v===[0,0,0,1][k])),'only exact axis-aligned Interior source');
   assert(!node.scale||node.scale.every(v=>v===1));
   const tr=node.translation??[0,0,0],P=access(p.attributes.POSITION),I=access(p.indices);
   assert.equal(P.a.componentType,5126);assert.equal(P.k,3);assert.equal(I.k,1);assert.equal(I.a.count%3,0);
   const v=i=>[0,1,2].map(k=>round(f32(bin.readFloatLE(P.off+12*i+4*k)+tr[k])/grid));
   const ix=i=>I.n===2?bin.readUInt16LE(I.off+2*i):bin.readUInt32LE(I.off+4*i);
   for(let i=0;i<I.a.count;i+=3)tris.push({slot:p.material,t:[ix(i),ix(i+1),ix(i+2)].map(v)});
  }
 }
 return{slots,tris,sha:sha(b)};
}
function getClus(r,name,slots){
 const b=read(r,name),u=i=>b.readUInt32LE(4*i),fl=i=>b.readFloatLE(4*i);assert.equal(u(0),0x53554c43);assert.equal(u(1),3);assert.equal(fl(8),grid);assert(fl(9)<=2*grid);
 const rows=[];
 for(let c=0;c<u(5);c++){
  const k=u(4)+20*c,tag=u(k+14),slot=tag&65535;
  if(((tag>>>16)&31)!==0||!slots.has(slot))continue;
  const how=u(k+12),n=(how&127)+1,v=((how>>>7)&127)+1,bits=[(how>>>14)&31,(how>>>19)&31,(how>>>24)&31];
  const wide=how&(1<<29),stride=wide?(bits.reduce((a,b)=>a+b)>48?8:4):2;
  const off=u(6)+u(k+7),start=off+Math.ceil(stride*v/4)*4;
  assert(start+n<=u(6)+u(7));assert(!(how&0x80000000));
  const low=[0,1,2].map(i=>round(f32(fl(k+i)-fl(k+4+i))/grid));
  const points=Array.from({length:v},(_,i)=>{
   const at=off+stride*i;
   let p=BigInt(u(at))|BigInt(u(at+1)&(wide?65535:3))<<32n;
   if(stride===8)p|=BigInt(u(at+4))<<48n;
   let shift=0n;
   return bits.map((b,k)=>{const a=Number((p>>shift)&((1n<<BigInt(b))-1n));shift+=BigInt(b);return low[k]+a;});
  });
  for(let i=0;i<n;i++){const w=u(start+i),ids=[w&255,(w>>>8)&255,(w>>>16)&255];assert(ids.every(k=>k<v));rows.push({slot,t:ids.map(i=>points[i])});}
 }
 return{tris:rows,sha:sha(b),step:fl(8),rounding:fl(9)};
}
function compareBags(a,b){assert.equal(a.size,b.size,'triangle multiset size');for(const[k,n]of a)assert.equal(b.get(k),n,'source to decoded CLUS '+k);}
function signature(rows){
 const edges=new Map, volumes=new Map, areas=new Map, points=new Map;
 for(const {slot,t:[a,b,c]} of rows){
   assert(new Set([pt(a),pt(b),pt(c)]).size===3,'degenerate source/cooked triangle');
   for(const p of [a,b,c])points.set(slot+':'+pt(p),{slot,p});
   for(const [x,y] of [[a,b],[b,c],[c,a]]){let u=pt(x),v=pt(y),sgn=u<v?1:-1,k=slot+':'+[u,v].sort().join('|');let old=edges.get(k)??[0,0];old[0]++;old[1]+=sgn;edges.set(k,old);}
   const x=b.map((v,k)=>BigInt(v-a[k])),y=c.map((v,k)=>BigInt(v-a[k]));
   const cross=[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];
   assert(cross.some(v=>v!==0n),'zero projected 3D area');
   const vol=cross.reduce((s,v,k)=>s+v*BigInt(a[k]),0n);
   volumes.set(slot,(volumes.get(slot)??0n)+vol);
   const ar=.5*Math.hypot(...cross.map(Number))*grid*grid;add(areas,slot,ar);
 }
 const boundary=[...edges].filter(([k,[n,t]])=>n!==2||t!==0).sort((a,b)=>a[0].localeCompare(b[0]));
 return{boundary,volumes,areas,points,edges};
}
// Detect a new geometric T-junction added by the refinement, including
// a previous vertex on a new edge. Exact integer-grid collinearity;
// bounding-box rejection limits expensive tests to actual local candidates.
function noNewTjunction(a,b){
 const byPoints=new Map,byEdges=new Map;
 for(const {slot,p} of b.points.values()){if(!byPoints.has(slot))byPoints.set(slot,[]);byPoints.get(slot).push(p);}
 for(const key of b.edges.keys()){
   const [id,value]=key.split(':'),slot=Number(id),[x,y]=value.split('|').map(z=>z.split(',').map(Number));
   if(!byEdges.has(slot))byEdges.set(slot,[]);byEdges.get(slot).push({key,x,y});
 }
 const between=(p,a,b)=>{
   if(pt(p)===pt(a)||pt(p)===pt(b))return false;
   if(p.some((v,i)=>v<Math.min(a[i],b[i])||v>Math.max(a[i],b[i])))return false;
   const d=b.map((v,i)=>BigInt(v-a[i])),e=p.map((v,i)=>BigInt(v-a[i]));
   return d[1]*e[2]===d[2]*e[1] && d[2]*e[0]===d[0]*e[2] && d[0]*e[1]===d[1]*e[0];
 };
 let checks=0;
 for(const [slot,points] of byPoints)for(const edge of byEdges.get(slot)){
   const newEdge=!a.edges.has(edge.key),list=newEdge?points:points.filter(p=>!a.points.has(slot+':'+pt(p)));
   for(const p of list){checks++;assert(!between(p,edge.x,edge.y),'new integer-grid T junction '+slot+' '+pt(p)+' on '+edge.key);}
 }
 return checks;
}
const reports=[];
for(const [g,c] of [['atelier-room.glb','atelier-room.clus'],['atelier-courtyard-exterior.glb','atelier-courtyard-exterior.clus']]){
 const a=getGlb(base,g),b=getGlb(next,g);assert.deepEqual(a.slots,b.slots);
 const ac=getClus(base,c,a.slots),bc=getClus(next,c,b.slots);
 compareBags(bag(a.tris),bag(ac.tris));compareBags(bag(b.tris),bag(bc.tris));
 const p=signature(ac.tris),q=signature(bc.tris);
 assert.deepEqual(p.boundary,q.boundary,'decoded non-manifold/open edge signature must be unchanged');
 const tJunctionChecks=noNewTjunction(p,q);
 const perSlot=[...p.volumes].map(([slot,old])=>{
  const delta=Number((q.volumes.get(slot)??0n)-old)*grid**3/6;
  return {slot,signedVolumeDeltaM3:delta,oldSurfaceAreaM2:p.areas.get(slot),newSurfaceAreaM2:q.areas.get(slot)};
 });
 reports.push({g,c,oldSourceSHA:a.sha,newSourceSHA:b.sha,oldCookSHA:ac.sha,newCookSHA:bc.sha,oldTriangles:a.tris.length,newTriangles:b.tris.length,oldBoundaryEdges:p.boundary.length,newBoundaryEdges:q.boundary.length,tJunctionChecks,perSlot,scope:'Exact signed grid-integral residual over unchanged boundary, not a closed-body mass measurement'});
}
assert.equal(reports[0].oldTriangles,3528);assert.equal(reports[1].oldTriangles,4641);
for(const n of ['scene-room-C-exterior.json','scene-detail-C-exterior.json'])assert.deepEqual(json(base,n),json(next,n));
for(const n of ['atelier-room.pics','atelier-courtyard.pics'])assert(read(base,n).equals(read(next,n)),n+' unchanged material pixels');
const rec=json(next,'atelier-masonry-face-detail-receipt.json'),added=reports.reduce((a,r)=>a+r.newTriangles-r.oldTriangles,0);
assert(added>0&&added===rec.added_triangles&&added<=rec.added_triangle_cap);
console.log(JSON.stringify({kind:'masonry-real-native-source-and-CLUS0-reception',reports,added,scope:'No image or performance claim; source and decoded oriented geometry multiset, fixed boundary and independent grid signed-volume comparison.'},null,2));
