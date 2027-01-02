// Supplemental source/quantization gate. Run only AFTER masonry-detail-reception V2.
// node masonry-detail-supplement.mjs OLD NEW [V2_REPORT.json]
// --self OLD performs baseline with deliberate attribute and bound mutants.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const [base,next,reportPath]=process.argv.slice(2);
const self=base==='--self',oldRoot=self?next:base,newRoot=next;
assert(oldRoot&&newRoot&&(self||oldRoot!==newRoot));
const file=(r,n)=>fs.readFileSync(path.join(r,'cooked',n));
const grid=2**-14, scale=2**-447/6, qUnit=1n<<135n, f32=Math.fround;
const round=x=>Math.sign(x)*Math.floor(Math.abs(x)+.5);
const f=new DataView(new ArrayBuffer(4));
function dyadic(x){
 assert(Number.isFinite(x)&&f32(x)===x,'exact f32 source expected');
 f.setFloat32(0,x,true);const b=f.getUint32(0,true),exp=(b>>>23)&255,mant=b&0x7fffff;
 return (b>>>31?-1n:1n)*(exp===0?BigInt(mant):BigInt(mant|0x800000)<<BigInt(exp-1));
}
const plus=(a,b)=>a.map((v,k)=>v+b[k]),sub=(a,b)=>a.map((v,k)=>v-b[k]);
const det=(a,b,c)=>a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
const abs=x=>x<0n?-x:x;
function bound(a,b,c,d,e,f){
 // Seven exact perturbation terms: det(a+d,b+e,c+f)-det(a,b,c).
 return abs(det(d,b,c))+abs(det(a,e,c))+abs(det(a,b,f))+abs(det(d,e,c))+abs(det(d,b,f))+abs(det(a,e,f))+abs(det(d,e,f));
}
const canon=t=>[0,1,2].map(k=>[t[k],t[(k+1)%3],t[(k+2)%3]].map(p=>p.join(',')).join('|')).sort()[0];
const meta=(o,...keys)=>Object.fromEntries(Object.entries(o).filter(([k])=>!keys.includes(k)));
function read(r,n){
 const b=file(r,n),sz=b.readUInt32LE(12);assert.equal(b.toString('ascii',0,4),'glTF');assert.equal(b.readUInt32LE(4),2);
 const d=JSON.parse(b.toString('utf8',20,20+sz)),bin=b.subarray(28+sz);
 function acc(i){
  const a=d.accessors[i],v=d.bufferViews[a.bufferView];assert(v.buffer===0&&v.byteStride===undefined&&!a.sparse);
  const component={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}[a.componentType];
  const count={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type];assert(component&&count);
  const off=(v.byteOffset??0)+(a.byteOffset??0),length=component*count*a.count;assert(off+length<=bin.length);
  return {a,bytes:bin.subarray(off,off+length)};
 }
 const nodes=d.nodes.map(v=>meta(v,'mesh')),other=[],stone=[];
 for(const [ni,node] of d.nodes.entries()){
  if(node.mesh===undefined)continue;
  for(const [pi,p] of d.meshes[node.mesh].primitives.entries()){
   assert((p.mode??4)===4&&p.indices!==undefined);
   const id=ni+':'+pi,material=d.materials[p.material];
   if(material.extras?.surface!=='cut stone'){
    const attributes=Object.keys(p.attributes).sort().map(k=>[k,acc(p.attributes[k])]);
    other.push({id,meta:meta(p,'attributes','indices'),attrs:[...attributes,['indices',acc(p.indices)]]}); continue;
   }
   assert(node.matrix===undefined&&(!node.rotation||node.rotation.every((v,k)=>v===[0,0,0,1][k]))&&(!node.scale||node.scale.every(v=>v===1)));
   const tr=node.translation??[0,0,0],td=tr.map(dyadic),P=acc(p.attributes.POSITION),I=acc(p.indices);
   assert(P.a.componentType===5126&&P.a.type==='VEC3'&&I.a.type==='SCALAR'&&I.a.count%3===0);
   const ix=i=>I.a.componentType===5123?I.bytes.readUInt16LE(i*2):I.bytes.readUInt32LE(i*4);
   assert([5123,5125].includes(I.a.componentType));
   const pos=i=>{assert(i<P.a.count);return [0,1,2].map(k=>P.bytes.readFloatLE(i*12+k*4));};
   for(let i=0;i<I.a.count;i+=3){
    const src=[ix(i),ix(i+1),ix(i+2)].map(pos),raw=src.map(v=>plus(v.map(dyadic),td));
    const q=src.map(v=>v.map((x,k)=>BigInt(round(f32(x+tr[k])/grid))*qUnit));
    stone.push({slot:p.material,raw,q});
   }
  }
 }
 return{nodes,other,stone,slots:d.materials.map(m=>m.extras?.surface)};
}
function nonstone(a,b){
 assert.deepEqual(a.nodes,b.nodes,'all source node transforms/identity');
 assert.deepEqual(a.slots,b.slots,'material slot surface identity');
 assert.equal(a.other.length,b.other.length,'nonstone primitive count');
 let bytes=0;
 for(let i=0;i<a.other.length;i++){
  const p=a.other[i],q=b.other[i];assert.equal(p.id,q.id);assert.deepEqual(p.meta,q.meta);assert.equal(p.attrs.length,q.attrs.length);
  for(let k=0;k<p.attrs.length;k++){
   const [key,x]=p.attrs[k],[k2,y]=q.attrs[k];assert.equal(key,k2);
   assert.deepEqual(meta(x.a,'bufferView','byteOffset'),meta(y.a,'bufferView','byteOffset'));
   assert(x.bytes.equals(y.bytes),'nonstone source bytes altered '+p.id+' '+key);bytes+=x.bytes.length;
  }
 }
 return bytes;
}
function changed(a,b){
 const map=new Map;
 for(const [sign,arr] of [[-1,a.stone],[1,b.stone]])for(const t of arr){
  const k=t.slot+':'+canon(t.raw)+':'+canon(t.q);
  if(!map.has(k))map.set(k,{t,n:0});
  map.get(k).n+=sign;
 }
 return [...map.values()].filter(x=>x.n!==0);
}
function volumes(a,b){
 const rows=changed(a,b),out=new Map;
 for(const {t,n} of rows){
  if(!out.has(t.slot))out.set(t.slot,{anchor:t.raw[0],raw:0n,cooked:0n,quantBound:0n,arithmeticSum:0n,changed:0});
  const v=out.get(t.slot),p=t.raw.map(x=>sub(x,v.anchor)),q=t.q.map(x=>sub(x,v.anchor)),e=q.map((x,k)=>sub(x,p[k]));
  const raw=det(...p),cooked=det(...q),err=bound(...p,...e);
  assert(abs(cooked-raw)<=err,'exact determinant expansion');
  v.raw+=BigInt(n)*raw;v.cooked+=BigInt(n)*cooked;v.quantBound+=BigInt(Math.abs(n))*err;v.changed+=Math.abs(n);
  // All six absolute determinant monomials, for conservative source f64
  // arithmetic envelope; native local projected integrals have tighter scale.
  const [x,y,z]=p;for(const [i,j,k] of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]])v.arithmeticSum+=BigInt(Math.abs(n))*abs(x[i]*y[j]*z[k]);
 }
 return [...out].map(([slot,v])=>{
  assert(abs(v.cooked-v.raw)<=v.quantBound);
  return {slot,changedTriangles:v.changed,rawDeltaM3:Number(v.raw)*scale,cookedDeltaM3:Number(v.cooked)*scale,quantizationBoundM3:Number(v.quantBound)*scale,arithmeticEnvelopeM3:512*Number.EPSILON*Number(v.arithmeticSum)*scale};
 });
}
const output=[];
for(const [name,key] of [['atelier-room.glb','room'],['atelier-courtyard-exterior.glb','exterior']]){
 const a=read(oldRoot,name),b=read(newRoot,name),nonstoneBytes=nonstone(a,b),rows=volumes(a,b);
 if(self){
  assert.equal(rows.length,0);const x=b.other[0].attrs[0][1].bytes,orig=x[0];x[0]^=1;assert.throws(()=>nonstone(a,b),/nonstone source bytes altered/);x[0]=orig;assert.equal(nonstone(a,b),nonstoneBytes);
  assert.throws(()=>{const a=[1n,0n,0n],b=[0n,1n,0n],c=[0n,0n,1n],d=[1n,0n,0n],zero=[0n,0n,0n];assert(abs(det(plus(a,d),b,c)-det(a,b,c))<=0n,'omitted quantization error');},/omitted quantization error/);
 }else{
  const receipt=JSON.parse(file(newRoot,'atelier-masonry-face-detail-receipt.json'))[key];
  assert(receipt&&Number.isFinite(receipt.sum_abs_volume_residual_m3)&&receipt.sum_abs_volume_residual_m3>=0);
  const rawAbs=rows.reduce((s,v)=>s+Math.abs(v.rawDeltaM3),0),envelope=rows.reduce((s,v)=>s+v.arithmeticEnvelopeM3,0);
  assert(rawAbs<=receipt.sum_abs_volume_residual_m3+envelope,'actual raw volume exceeds native f32 receipt');
  for(const v of rows)assert(Math.abs(v.cookedDeltaM3)<=Math.abs(v.rawDeltaM3)+v.quantizationBoundM3+v.arithmeticEnvelopeM3,'grid volume exceeds derived bound');
  if(reportPath){
   const rep=JSON.parse(fs.readFileSync(reportPath)).reports.find(x=>x.g===name);assert(rep);
   for(const v of rows){const s=rep.perSlot.find(x=>x.slot===v.slot);assert(s);
    // Both computed exact lattice determinants over same unchanged boundary;
    // only Number conversion differs. No absolute tolerance floor.
    const expected=s.signedVolumeDeltaM3;assert(Math.abs(v.cookedDeltaM3-expected)<=8*Number.EPSILON*Math.max(Math.abs(expected),Math.abs(v.cookedDeltaM3)),'V2 cooked integral mismatch');}
  }
 }
 output.push({name,nonstonePrimitives:a.other.length,nonstoneBytes,rows});
}
console.log(JSON.stringify({kind:'masonry-native-reception-supplement',self,output},null,2));
