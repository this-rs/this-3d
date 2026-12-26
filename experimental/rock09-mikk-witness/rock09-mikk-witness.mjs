// Manual diagnostic only. No fetching, writing, product dependency or CI hook.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const MIKK = '851a109d9a418d78f7c731fe2c14350728bbd7ab4168b72a23927a7fc2ff339e';
const [modulePath, sourceDir, cookedPath, ...extra] = process.argv.slice(2);
assert(modulePath && !extra.length && (!cookedPath || sourceDir),
  'Usage: node rock09-mikk-witness.mjs /path/to/mikktspace.module.js [source-dir [cooked.glb]]');
const moduleFile = resolve(modulePath);
const moduleBytes = await readFile(moduleFile);
assert.equal(sha(moduleBytes), MIKK, 'Three 0.187.0 Mikk source identity mismatch');
const {generateTangents} = await import('data:text/javascript;base64,'+moduleBytes.toString('base64'));
assert.equal(typeof generateTangents, 'function');
const pack = values => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeFloatLE(v, 4 * i));
  return b;
};
const unpack = b => Float32Array.from({length: b.length / 4}, (_, i) => b.readFloatLE(4 * i));
const words = b => Array.from({length: b.length / 2}, (_, i) => b.readUInt16LE(i * 2));
const expand = (b, stride, ids) => Buffer.concat(ids.map(i => b.subarray(i*stride,(i+1)*stride)));
function generate(p,n,u) {
  const t = generateTangents(unpack(p),unpack(n),unpack(u));
  assert.equal(t.length,p.length/12*4);
  // Three BufferGeometryUtils.computeMikkTSpaceTangents default glTF conversion:
  // image V convention, once only. No vertical UV or green-channel flip.
  for(let i=3;i<t.length;i+=4)t[i]=-t[i];
  for(let i=0;i<t.length;i++) assert(Number.isFinite(t[i]));
  return pack(t);
}
function reindex(p,n,u,ids,t) {
  assert.equal(t.length,ids.length*16);
  const keys=new Map(),vertices=[[],[],[],[]],indices=[];
  for(let j=0;j<ids.length;j++){
    const i=ids[j],tb=t.subarray(j*16,(j+1)*16);
    const key=i+':'+tb.toString('hex');
    if(!keys.has(key)){
      keys.set(key,keys.size);
      [p,n,u].forEach((b,k)=>vertices[k].push(b.subarray(i*[12,12,8][k],(i+1)*[12,12,8][k])));
      vertices[3].push(tb);
    }
    indices.push(keys.get(key));
  }
  const attributes=vertices.map(v=>Buffer.concat(v));
  [p,n,u].forEach((b,k)=>assert(expand(attributes[k],[12,12,8][k],indices).equals(expand(b,[12,12,8][k],ids))));
  assert(expand(attributes[3],16,indices).equals(t));
  assert(keys.size<=120000 && indices.length<=3*160000);
  return {count:keys.size,indices,attributes};
}
function tangentFrame(t,j) {
  return [0,1,2,3].map(k=>t.readFloatLE(j*16+k*4)||0);
}
const p=pack([0,0,0,1,0,0,0,1,0,1,1,0]);
const n=pack([0,0,1,0,0,1,0,0,1,0,0,1]);
const faces=[0,1,2,1,3,2];
const controls={};
for(const [name,uv,last,expected] of [
  ['mirrored',[0,0,1,0,0,1,0,0],[0,-1,0,1],6],
  ['continuous',[0,0,1,0,0,1,1,1],[1,0,0,-1],4],
]){
  const u=pack(uv),t=generate(expand(p,12,faces),expand(n,12,faces),expand(u,8,faces));
  for(let j=0;j<3;j++)assert.deepEqual(tangentFrame(t,j),[1,0,0,-1]);
  for(let j=3;j<6;j++)assert.deepEqual(tangentFrame(t,j),last);
  const result=reindex(p,n,u,faces,t);
  assert.equal(result.count,expected);
  // A mutation overwriting the old shared index cannot reconstruct all corners.
  const overwrite=Buffer.alloc(64);
  for(let j=0;j<faces.length;j++)t.copy(overwrite,faces[j]*16,j*16,(j+1)*16);
  assert.equal(expand(overwrite,16,faces).equals(t),name==='continuous');
  assert(generate(expand(p,12,faces),expand(n,12,faces),expand(u,8,faces)).equals(t));
  controls[name]={source_vertices:4,reindexed_vertices:result.count,old_index_overwrite:name==='continuous'?'equivalent':'rejected'};
}
const receipt={algorithm:'Three 0.187.0 MikkTSpace JS, documented negateSign=true',module_sha256:MIKK,controls};
if(sourceDir){
  const g=await readFile(join(sourceDir,'rock_09_1k.gltf'));
  const b=await readFile(join(sourceDir,'rock_09.bin'));
  assert.equal(sha(g),'636e57eb0090889627da18edaec202ff9f65f83101b94f91b7da4d21dc080ab9');
  assert.equal(sha(b),'780c37d6fc11ca3a01c3763535ef883908b6007271a46bd446d2289ded820751');
  const doc=JSON.parse(g);
  assert.deepEqual(doc.meshes[0].primitives[0].attributes,{POSITION:0,NORMAL:1,TEXCOORD_0:2});
  const get=i=>{const v=doc.bufferViews[i];assert.equal(v.buffer,0);return b.subarray(v.byteOffset,v.byteOffset+v.byteLength);};
  const [p,n,u,index]=[0,1,2,3].map(get), ids=words(index);
  const ep=expand(p,12,ids),en=expand(n,12,ids),eu=expand(u,8,ids),t=generate(ep,en,eu);
  const q=reindex(p,n,u,ids,t);
  assert.equal(ids.length,37248);assert.equal(q.count,6628);
  assert.equal(sha(t),'5e600ee6c1e1c75b95f4b4bbd76ae80edf0156590cd772e629cad04639b74a8e');
  assert(generate(ep,en,eu).equals(t));
  assert.equal(sha(ep),'d4e947b6622aab7f538cad8d1bc02094d357e5dada4c79c56ff00deb51f00542');
  assert.equal(sha(en),'24f47f0f799f604ae616e8a5958421081050ddaed436058b91cf08bfd628eb10');
  assert.equal(sha(eu),'f9678e3cce220722f14a4d806ac04689bef89fcb81e696efdf53217e86359bb3');
  for(let j=0;j<ids.length;j++)assert.equal(t.readFloatLE(j*16+12),1);
  receipt.rock09={source_vertices:6628,output_vertices:q.count,triangles:ids.length/3,exact_corner_attributes:true,tangent_sha256:sha(t),handedness_positive:ids.length};
  if(cookedPath){
    const c=await readFile(cookedPath);
    assert.equal(sha(c),'e094b18eb75b5329f3c22abbe71fa04631d23ea45eace5c950d9a5be6ddddcaf');
    assert.equal(c.readUInt32LE(0),0x46546c67);
    assert.equal(c.readUInt32LE(4),2);
    assert.equal(c.readUInt32LE(8),c.length);
    const l=c.readUInt32LE(12);assert.equal(c.readUInt32LE(16),0x4e4f534a);
    const d=JSON.parse(c.subarray(20,20+l)),bin=c.subarray(28+l);
    assert.equal(c.readUInt32LE(24+l),0x004e4942);
    assert.equal(c.readUInt32LE(20+l),bin.length);
    const a=d.meshes[0].primitives[0];
    const get=i=>{const x=d.accessors[i],v=d.bufferViews[x.bufferView];assert.equal(v.buffer,0);assert(!v.byteStride&&!x.byteOffset);return bin.subarray(v.byteOffset,v.byteOffset+v.byteLength);};
    assert.equal(d.accessors[a.indices].componentType,5123);
    const jj=words(get(a.indices));
    for(const [name,stride,source] of [['POSITION',12,ep],['NORMAL',12,en],['TEXCOORD_0',8,eu],['TANGENT',16,t]]) {
      assert(expand(get(a.attributes[name]),stride,jj).equals(source),name+' stream changed');
    }
    assert.equal(d.images.length,3); assert.equal(d.materials[0].normalTexture.index,2);
    assert.deepEqual(d.samplers,[{magFilter:9729,minFilter:9729,wrapS:10497,wrapT:10497}]);
    assert(!d.materials[0].doubleSided);
    receipt.cooked={sha256:sha(c),bytes:c.length,exact_expanded_attributes:true,scope:'one-sided linear-repeat without mips',normal_map_roles:3};
  }
}
console.log(JSON.stringify(receipt,null,2));
