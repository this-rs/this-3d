import {equal,deepEqual,ok,rejects,throws} from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {AnimationMixer} from 'three';
import {createAssetCatalog,inspectLocalGlb} from '../src/asset-catalog.js';
import {loadAssetGlb} from '../src/asset-three.js';

// Entirely synthetic: triangle and a named two-key translation clip.
function fixture(edit){
  const bin=Buffer.alloc(76);
  [0,0,0,1,0,0,0,1,0].forEach((value,i)=>bin.writeFloatLE(value,i*4));
  [0,1,2].forEach((value,i)=>bin.writeUInt16LE(value,36+i*2));
  bin.writeFloatLE(1,48);
  bin.writeFloatLE(1,64);
  const doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Marker',mesh:0}],
    buffers:[{byteLength:76}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:6},
      {buffer:0,byteOffset:44,byteLength:8},{buffer:0,byteOffset:52,byteLength:24}],
    accessors:[
      {bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},
      {bufferView:1,componentType:5123,count:3,type:'SCALAR'},
      {bufferView:2,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},
      {bufferView:3,componentType:5126,count:2,type:'VEC3'},
    ],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],
    animations:[{name:'glide',samplers:[{input:2,output:3}],
      channels:[{sampler:0,target:{node:0,path:'translation'}}]}],
  };
  edit?.(doc,bin);
  const raw=Buffer.from(JSON.stringify(doc));
  const pad=Buffer.alloc((4-raw.length%4)%4,0x20), json=Buffer.concat([raw,pad]);
  const out=Buffer.alloc(28+json.length+bin.length);
  out.writeUInt32LE(0x46546c67,0);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);
  out.writeUInt32LE(json.length,12);out.writeUInt32LE(0x4e4f534a,16);json.copy(out,20);
  out.writeUInt32LE(bin.length,20+json.length);out.writeUInt32LE(0x004e4942,24+json.length);
  bin.copy(out,28+json.length);
  return out;
}
const record=(bytes,id='sample')=>({id,bytes,sha256:createHash('sha256').update(bytes).digest('hex'),
  license:'CC0-1.0',provenance:'Synthetic geometry generated in this test'});
test('catalog owns immutable copies and displays only stable IDs and named clips',async()=>{
  const bytes=fixture(),info=inspectLocalGlb(bytes);
  equal(info.triangles,1);equal(info.vertices,3);deepEqual(info.clips,['glide']);
  const catalog=await createAssetCatalog([record(bytes)]);
  bytes.fill(0);
  const data=catalog.read('sample');new Uint8Array(data).fill(0);
  equal(inspectLocalGlb(catalog.read('sample')).triangles,1);
  deepEqual(catalog.list(),[{id:'sample',clips:['glide']}]);
  catalog.metadata('sample').clips.length=0;
  deepEqual(catalog.metadata('sample').clips,['glide']);
  throws(()=>catalog.read('unknown'),/unknown asset/);
});

test('rejects denied references, over-budget assets and invalid ordinary data',async()=>{
  const valid=fixture();
  throws(()=>inspectLocalGlb(valid,{vertices:2}),/geometry budget/);
  throws(()=>inspectLocalGlb(valid.subarray(0,-8)),/header/);
  throws(()=>inspectLocalGlb(fixture(doc=>doc.images=[{uri:'icon.png'}])),/references/);
  throws(()=>inspectLocalGlb(fixture(doc=>doc.buffers[0].byteLength=80)),/embedded buffer/);
  throws(()=>inspectLocalGlb(fixture((_,bytes)=>bytes.writeUInt16LE(3,36))),/index out of bounds/);
  throws(()=>inspectLocalGlb(fixture(doc=>doc.nodes[0].children=[0])),/cyclic/);
  await rejects(createAssetCatalog([record(valid,'not/a/catalog/id')]),/manifest/);
  await rejects(createAssetCatalog([{...record(valid),sha256:'0'.repeat(64)}]),/hash mismatch/);
});

test('Three decodes approved synthetic bytes and plays the named clip without fetching',async()=>{
  const orig=globalThis.fetch;
  globalThis.fetch=()=>{throw new Error('unexpected network request')};
  try{
    const catalog=await createAssetCatalog([record(fixture())]);
    const gltf=await loadAssetGlb(catalog,'sample');
    const mesh=gltf.scene.getObjectByName('Marker');
    ok(mesh?.isMesh);
    const mixer=new AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations[0]).play();
    mixer.setTime(.5);
    equal(mesh.position.x,.5);
    await rejects(loadAssetGlb(catalog,'bad-id'),/Unknown asset/);
  }finally{globalThis.fetch=orig}
});
