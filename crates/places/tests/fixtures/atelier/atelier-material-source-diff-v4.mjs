// Compare untouched baseline C and explicit material candidate before capture.
// Usage: node atelier-material-source-diff.mjs <baseline-proof-root> <candidate-proof-root>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [base,candidate,...extra]=process.argv.slice(2);
assert(base&&candidate&&!extra.length&&base!==candidate);
const read=(r,n)=>fs.readFileSync(path.join(r,n));
const json=(r,n)=>JSON.parse(read(r,n));
const sha=b=>createHash('sha256').update(b).digest('hex');
function glb(r,n){
 const b=read(r,'cooked/'+n);assert.equal(b.toString('ascii',0,4),'glTF');assert.equal(b.readUInt32LE(4),2);
 assert.equal(b.readUInt32LE(8),b.length);
 const size=b.readUInt32LE(12);assert.equal(b.toString('ascii',16,20),'JSON');
 const doc=JSON.parse(b.toString('utf8',20,20+size)), off=20+size;
 assert.equal(b.toString('ascii',off+4,off+8),'BIN\0');assert.equal(off+8+b.readUInt32LE(off),b.length);
 const bin=b.subarray(off+8);
 const views=doc.bufferViews;
 const slice=(i,local=0,count)=>{const v=views[i];assert(v&&v.buffer===0&&Number.isInteger(v.byteLength));const start=(v.byteOffset??0)+local;const end=start+(count??v.byteLength);assert(local>=0&&end<=v.byteLength+(v.byteOffset??0)&&end<=bin.length);return bin.subarray(start,end);};
 const accessor=i=>{const a=doc.accessors[i];assert(a&&a.sparse===undefined);const v=views[a.bufferView];assert(v.byteStride===undefined);const n={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type],width={5121:1,5123:2,5125:4,5126:4,5120:1,5122:2}[a.componentType];assert(n&&width);const {bufferView,byteOffset,...meta}=a;return{meta,bytes:slice(bufferView,byteOffset??0,a.count*n*width)};};
 const texture=i=>{const own=doc.textures[i],image=doc.images[own.source];assert(own&&image&&image.bufferView!==undefined);return{mime:image.mimeType,sampler:own.sampler??null,bytes:slice(image.bufferView)};};
 return{doc,accessor,texture,sha:sha(b)};
}
const mapSlots=m=>[m.pbrMetallicRoughness?.baseColorTexture,m.pbrMetallicRoughness?.metallicRoughnessTexture,m.normalTexture,m.occlusionTexture];
const withoutTextureIndex=m=>{const z=structuredClone(m);for(const t of mapSlots(z))if(t)delete t.index;return z};
const eps=1e-5, reports=[], mapping={};
function nativePictureKeys(doc){
 const keys=[],slots=doc.materials.map(m=>{
  const maps=mapSlots(m);
  if(!maps.some(Boolean))return null;
  const named=maps.map(t=>{
   if(!t)return null;
   assert(!t.extensions?.KHR_texture_transform&&t.texCoord===undefined);
   const tex=doc.textures[t.index];
   assert(tex.sampler===undefined||doc.samplers[tex.sampler]?.wrapS===10497&&doc.samplers[tex.sampler]?.wrapT===10497,'explicit exporter uses repeat sampler');
   return tex.source;
  });
  const key=JSON.stringify([named,m.normalTexture?.scale??1,m.occlusionTexture?.strength??1]);
  let k=keys.indexOf(key);if(k<0){k=keys.length;keys.push(key);}return k;
 });
 return{slots,count:keys.length};
}
function pics(r,name){
 const b=read(r,'cooked/'+name),u=i=>b.readUInt32LE(4*i);
 assert.equal(u(0),0x53434950);assert.equal(u(1),1);assert.equal(u(4),8+5*u(2));assert(4*(u(4)+2*u(3))<=b.length);
 const rows=[];let first=0;
 for(let i=0;i<u(2);i++){const at=8+5*i,w=u(at),h=u(at+1);assert(w>0&&h>0&&(w&(w-1))===0&&(h&(h-1))===0);assert.equal(u(at+2),first);assert.equal(u(at+3),0);
  let pages=1;
  for(let k=0;k<Math.max(0,Math.log2(Math.max(w,h))-6);k++)pages+=Math.ceil(Math.max(1,w>>k)/128)*Math.ceil(Math.max(1,h>>k)/128);
  rows.push({size:[w,h],virtual_pages:pages});first+=pages;
 }
 assert.equal(first,u(3));return{rows,pages:first,bytes:b.length,sha:sha(b)};
}
for(const name of ['atelier-room.glb','atelier-courtyard-exterior.glb']){
 const a=glb(base,name), b=glb(candidate,name), x=a.doc,y=b.doc;
 for(const k of ['nodes','scenes','scene','extensions','extensionsUsed','extensionsRequired','asset'])assert.deepEqual(x[k],y[k],name+' '+k);
 assert.equal(x.materials.length,y.materials.length);
 mapping[name]=[nativePictureKeys(x),nativePictureKeys(y)];
 assert.equal(x.meshes.length,y.meshes.length);
 let woodChanged=0,stoneChanged=0,otherMaps=0,allTriangles=0;
 for(let j=0;j<x.materials.length;j++){
  const m=x.materials[j],n=y.materials[j],surf=m.extras?.surface,along=surf==='wood'&&m.extras?.cut==='along',stone=surf==='cut stone'||surf==='rock';
  const p=withoutTextureIndex(m),q=withoutTextureIndex(n);
  if(along){
   const old=m.extras.metres, now=n.extras.metres, ov=m.extras.metres_v??old;
   const ratio=now/old;assert([1,2,4,8].some(k=>Math.abs(k-ratio)<eps));
   assert.equal(n.extras.metres_v??now,ov);
   if(ratio>1)assert.equal(n.extras.base_repeat_m,old);
   q.extras.metres=old;
   if(m.extras.metres_v===undefined)delete q.extras.metres_v;
   delete q.extras.base_repeat_m;
  }
  assert.deepEqual(p,q,name+' material '+j);
  for(const [k,l] of mapSlots(m).map((v,i)=>[v,mapSlots(n)[i]])){
   assert.equal(!!k,!!l);if(!k)continue;
   const u=a.texture(k.index),v=b.texture(l.index);
   assert.equal(u.mime,v.mime);assert.equal(u.sampler,v.sampler);
   if(stone){stoneChanged+=!u.bytes.equals(v.bytes);}
   else if(along){woodChanged+=!u.bytes.equals(v.bytes);}
   else {assert(u.bytes.equals(v.bytes),name+' unrelated map '+j);otherMaps++;}
  }
 }
 for(let i=0;i<x.meshes.length;i++){
  const m=x.meshes[i],n=y.meshes[i];assert.equal(m.primitives.length,n.primitives.length);
  for(let j=0;j<m.primitives.length;j++){
   const p=m.primitives[j],q=n.primitives[j];assert.equal(p.material,q.material);assert.equal(p.mode,q.mode);
   assert.deepEqual(Object.keys(p.attributes),Object.keys(q.attributes));
   const material=x.materials[p.material],newMaterial=y.materials[q.material],along=material.extras?.surface==='wood'&&material.extras?.cut==='along';
   const old=a.accessor(p.indices),fresh=b.accessor(q.indices);
   assert.deepEqual(old.meta,fresh.meta);assert(old.bytes.equals(fresh.bytes));allTriangles+=old.meta.count/3;
   for(const k of Object.keys(p.attributes)){
    const old=a.accessor(p.attributes[k]),fresh=b.accessor(q.attributes[k]);
    if(k!=='TEXCOORD_0'||!along){assert.deepEqual(old.meta,fresh.meta);assert(old.bytes.equals(fresh.bytes),name+' geometry/chart '+i+' '+k);continue;}
    assert.deepEqual(old.meta,fresh.meta);assert.equal(old.meta.componentType,5126);assert.equal(old.meta.type,'VEC2');
    const m=material.extras.metres,n=newMaterial.extras.metres;
    // UV origin includes a fixed part-slot phase, so compare physical differences,
    // not absolute coordinates. V must stay exact.
    const u0=old.bytes.readFloatLE(0),v0=fresh.bytes.readFloatLE(0);
    for(let k=0;k<old.meta.count;k++){
     assert.equal(old.bytes.readFloatLE(k*8+4),fresh.bytes.readFloatLE(k*8+4));
     assert(Math.abs((old.bytes.readFloatLE(k*8)-u0)*m-(fresh.bytes.readFloatLE(k*8)-v0)*n)<eps,name+' metric U '+i);
    }
   }
  }
 }
 assert(allTriangles>0);
 reports.push({name,baselineSHA:a.sha,candidateSHA:b.sha,allTriangles,woodChanged,stoneChanged,otherMaps});
}
assert(reports.some(x=>x.woodChanged>0)&&reports.some(x=>x.stoneChanged>0));
for(const file of ['scene-room-C-exterior.json','scene-detail-C-exterior.json']){
 const a=json(base,'cooked/'+file),b=json(candidate,'cooked/'+file);
 for(const [doc,k] of [[a,0],[b,1]]){
  const room=mapping['atelier-room.glb'][k],ext=mapping['atelier-courtyard-exterior.glb'][k];
  room.slots.forEach((v,i)=>assert.equal(doc.matters[i].picture??null,v,'native room picture key'));
  const offset=doc.matters.length-ext.slots.length;
  for(let i=room.slots.length;i<offset;i++)assert.equal(doc.matters[i].picture??null,null,'texture-free specimen');
  ext.slots.forEach((v,i)=>assert.equal(doc.matters[offset+i].picture??null,v===null?null:room.count+v,'native exterior picture key'));
 }
 assert.equal(a.matters.length,b.matters.length);
 for(let i=0;i<a.matters.length;i++){assert.equal(a.matters[i].picture==null,b.matters[i].picture==null);delete a.matters[i].picture;delete b.matters[i].picture;}
 assert.deepEqual(a,b,'same source illumination/camera/geometry instances and budgets');
}
for(const file of ['marble-heterogeneous.glb','marble.glb','limestone.glb','wood-fine.glb','atelier-fixture-manifest.json'])assert(read(base,'assets/'+file).equals(read(candidate,'assets/'+file)),file);
const rec=json(candidate,'cooked/atelier-material-profile-receipt.json');
assert.equal(rec.stone_side,2048);assert.equal(rec.common_side,512);assert.equal(rec.organic_wood,true);
const oldPics=pics(base,'atelier-courtyard.pics'),newPics=pics(candidate,'atelier-courtyard.pics');
const newRoom=pics(candidate,'atelier-room.pics');
assert.equal(oldPics.rows.length,26);assert.equal(oldPics.pages,572);
assert.deepEqual(rec.combined.map(p=>({size:p.size,virtual_pages:p.virtual_pages})),newPics.rows);
assert.deepEqual(rec.room.map(p=>({size:p.size,virtual_pages:p.virtual_pages})),newRoom.rows);
assert.equal(newPics.rows.length,mapping['atelier-room.glb'][1].count+mapping['atelier-courtyard-exterior.glb'][1].count);
// Predicted from the original real GLB indexed drawable span census.
// A mismatch is a diagnostic gate, not permission to increase GPU residency.
assert.equal(newPics.pages,2268,'predicted material page census; inspect any source rounding mismatch');
assert.equal(newPics.rows.length,28);
assert.equal(newRoom.pages,1816);
const sum=list=>list.reduce((v,row)=>({pages:v.pages+row.virtual_pages,rgbBytes:v.rgbBytes+row.source_rgb_bytes}),{pages:0,rgbBytes:0});
assert.equal(sum(rec.combined).rgbBytes,234*1024*1024);
console.log(JSON.stringify({kind:'atlas-profile-source-only-preflight',reports,virtualSource:sum(rec.combined),oldPics:{pages:oldPics.pages,bytes:oldPics.bytes,sha:oldPics.sha},newPics:{pages:newPics.pages,bytes:newPics.bytes,sha:newPics.sha},scope:'No render result, no GPU residency claim; receipt count and raw material identity from native source.'},null,2));
