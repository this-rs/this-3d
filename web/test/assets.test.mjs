import {equal,deepEqual,ok,rejects,throws} from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {AnimationMixer} from 'three';
import {cookStaticMeshGlb,cookStaticMeshGlbParts} from '../authoring/mesh-asset.js';
import {ASSET_LIMITS,MEASURED_STATIC_PROFILE,POSITION_MORPH_PROFILE,assetCatalogProfile,createAssetCatalog,inspectLocalGlb} from '../src/asset-catalog.js';
import {loadAssetGlb} from '../src/asset-three.js';

// Entirely synthetic: triangle and a named two-key translation clip.
function fixture(edit){
  let bin=Buffer.alloc(76);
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
  const extra=edit?.(doc,bin);
  if(Buffer.isBuffer(extra)){bin=extra;doc.buffers[0].byteLength=bin.length;}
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

test('rejects non-finite float positions and named clip output during admission',async()=>{
  for(const [offset,value] of [[4,NaN],[64,Infinity]]){
    const bytes=fixture((_,bin)=>bin.writeFloatLE(value,offset));
    throws(()=>inspectLocalGlb(bytes),/non-finite float accessor/);
    await rejects(createAssetCatalog([record(bytes)]),/non-finite float accessor/);
  }
  const bytes=fixture(doc=>doc.accessors[0].min=[null,0,0]);
  throws(()=>inspectLocalGlb(bytes),/accessor bounds/);
});

function skinnedTriangle(shorterSkin=false,slot=1){
  return fixture((doc,bin)=>{
    const joints=Buffer.from([slot,0,0,0,slot,0,0,0,slot,0,0,0]);
    const weights=Buffer.alloc(48);
    for(let i=0;i<3;i++)weights.writeFloatLE(1,i*16);
    doc.bufferViews.push({buffer:0,byteOffset:76,byteLength:12},
      {buffer:0,byteOffset:88,byteLength:48});
    doc.accessors.push({bufferView:4,componentType:5121,count:3,type:'VEC4'},
      {bufferView:5,componentType:5126,count:3,type:'VEC4'});
    Object.assign(doc.meshes[0].primitives[0].attributes,{JOINTS_0:4,WEIGHTS_0:5});
    doc.nodes.push({name:'root-joint',children:[2]},{name:'tip-joint'});
    doc.nodes[0].skin=0;
    doc.scenes[0].nodes.push(1);
    doc.skins=[{joints:[1,2],skeleton:1}];
    if(shorterSkin){
      doc.nodes.push({name:'other-user-of-mesh',mesh:0,skin:1});
      doc.scenes[0].nodes.push(3);
      doc.skins.push({joints:[1],skeleton:1});
    }
    return Buffer.concat([bin,joints,weights]);
  });
}

test('joint indices are checked against each skin reusing the mesh',async()=>{
  equal(inspectLocalGlb(skinnedTriangle()).vertices,3);
  equal(inspectLocalGlb(skinnedTriangle(true,0)).vertices,6);
  throws(()=>inspectLocalGlb(skinnedTriangle(false,2)),/joint index out of bounds/);
  const bytes=skinnedTriangle(true);
  await rejects(createAssetCatalog([record(bytes)]),/joint index out of bounds for using skin/);
});

test('rejects a wrong digest before deep parsing but applies byte budgets before hashing',async()=>{
  const unreadable=fixture(doc=>doc.asset.version='1.0');
  await rejects(createAssetCatalog([{...record(unreadable),sha256:'0'.repeat(64)}]),/hash mismatch/);
  await rejects(createAssetCatalog([record(unreadable)]),/expected glTF 2.0 asset/);
  await rejects(createAssetCatalog([record(unreadable)],{catalogBytes:unreadable.length-1}),/catalog byte budget/);
  await rejects(createAssetCatalog([record(unreadable)],{bytes:unreadable.length-1}),/byte budget/);
});

/** What `work` gives, or why it was refused, and the bytes that arrays were asked to hold meanwhile. */
async function asked(work){
  const names=['ArrayBuffer','Int8Array','Uint8Array','Uint8ClampedArray','Int16Array','Uint16Array','Int32Array','Uint32Array','Float32Array','Float64Array'];
  const own=names.map(name=>globalThis[name]),Store=globalThis.ArrayBuffer;
  let bytes=0,made,refused;
  names.forEach((name,k)=>{globalThis[name]=new Proxy(own[k],{construct(target,args){
    const array=Reflect.construct(target,args);
    if(!(args[0] instanceof Store))bytes+=array.byteLength;
    return array;
  }});});
  try{made=await work();}catch(error){refused=String(error.message);}finally{names.forEach((name,k)=>{globalThis[name]=own[k];});}
  return {made,refused,bytes};
}

test('what is refused has asked for no memory, opened nothing and left nothing',async t=>{
  const opened=[],{fetch}=globalThis;
  globalThis.fetch=(...told)=>{opened.push(told);throw new Error('nothing is fetched');};
  t.after(()=>{globalThis.fetch=fetch;});
  // Files of a few hundred bytes that say they hold hundreds of millions.
  const huge=(doc,count)=>{doc.accessors[0].count=count;doc.bufferViews[0].byteLength=12*count;doc.buffers[0].byteLength=12*count+40;};
  const files={
    'as many points as fill a gigabyte':fixture(doc=>huge(doc,1e8)),
    'as many corners':fixture(doc=>{doc.accessors[1].count=3e8;doc.bufferViews[1].byteLength=6e8;}),
    'as many points as a number holds':fixture(doc=>huge(doc,2**53-1)),
    'a buffer somewhere else':fixture(doc=>{doc.buffers[0].uri='https://example.test/points.bin';}),
    'a picture somewhere else':fixture(doc=>{doc.images=[{uri:'file:///etc/hosts'}];}),
    'a buffer written in its own name':fixture(doc=>{doc.buffers[0].uri='data:application/octet-stream;base64,AAAA';}),
    'a point that is nowhere':fixture((_,bin)=>bin.writeFloatLE(NaN,4)),
  };
  const good=fixture();
  for(const [what,bytes] of Object.entries(files)){
    const alone=await asked(()=>inspectLocalGlb(bytes));
    ok(alone.refused&&alone.bytes<=2*bytes.length,`${what}: ${alone.bytes} bytes for ${bytes.length}, ${alone.refused}`);
    // Among others that are fine, none of them is there.
    const among=await asked(()=>createAssetCatalog([record(good,'good'),record(bytes,'other')]));
    ok(among.refused&&!among.made&&among.bytes<=4*(good.length+bytes.length),`${what}: ${among.bytes} bytes, ${among.refused}`);
  }
  const {made,bytes}=await asked(()=>createAssetCatalog([record(good,'good')]));
  ok(made.metadata('good').triangles===1&&bytes>0,'what is admitted is counted: '+bytes);
  deepEqual(opened,[]);

  // The cook looks at how much there is first.
  const positions=Array.from({length:300},(_,k)=>[Math.cos(k),Math.sin(k),k/100]),face=k=>({vertices:[k%298,k%298+1,k%298+2]});
  const faces=Array.from({length:ASSET_LIMITS.triangles},(_,k)=>face(k)),cooked=await asked(()=>cookStaticMeshGlb({positions,faces})),beyond=await asked(()=>cookStaticMeshGlb({positions,faces:[...faces,face(0)]}));
  ok(cooked.made.byteLength>9e5&&cooked.bytes>=cooked.made.byteLength,'cooked with '+cooked.bytes);
  ok(/geometry budget/.test(beyond.refused)&&beyond.bytes===0,`${beyond.refused}, ${beyond.bytes} bytes`);
  const parts=await asked(()=>cookStaticMeshGlbParts({positions,faces:Array(240_001).fill(face(0))}));
  ok(/partition/.test(parts.refused)&&parts.bytes===0,`${parts.refused}, ${parts.bytes} bytes`);
});

function truncatedPngTriangle(){
  return fixture((doc,bin)=>{
    // A plausible IHDR for a 2x2 PNG, but no image data to decode.
    const ihdr=Buffer.from('89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a73','hex');
    const uv=Buffer.alloc(24);
    uv.writeFloatLE(1,8);uv.writeFloatLE(1,20);
    doc.bufferViews.push({buffer:0,byteOffset:76,byteLength:24},{buffer:0,byteOffset:100,byteLength:ihdr.length});
    doc.accessors.push({bufferView:4,componentType:5126,count:3,type:'VEC2'});
    doc.images=[{bufferView:5,mimeType:'image/png'}];
    doc.textures=[{source:0}];
    doc.materials=[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}];
    doc.meshes[0].primitives[0].material=0;
    doc.meshes[0].primitives[0].attributes.TEXCOORD_0=4;
    return Buffer.concat([bin,uv,ihdr,Buffer.alloc(3)]);
  });
}

test('loader rejects a decoder error instead of returning a missing texture map',async t=>{
  const savedSelf=globalThis.self, savedBitmap=globalThis.createImageBitmap;
  let decodes=0;
  globalThis.self=globalThis;
  globalThis.createImageBitmap=async blob=>{
    decodes++;
    equal(blob.type,'image/png');
    equal(blob.size,33);
    throw new DOMException('PNG has no image data','InvalidStateError');
  };
  // Three logs the swallowed decode failure itself. Verify the public
  // loader rejects it as well; only the browser decoder is simulated here.
  const log=t.mock.method(console,'error',()=>{});
  try{
    const catalog=await createAssetCatalog([record(truncatedPngTriangle())]);
    equal(catalog.metadata('sample').texturePixels,4);
    await rejects(loadAssetGlb(catalog,'sample'),/failed to decode embedded texture for asset sample/);
    equal(decodes,1);
    equal(log.mock.callCount(),1);
  }finally{
    if(savedSelf===undefined)delete globalThis.self;else globalThis.self=savedSelf;
    if(savedBitmap===undefined)delete globalThis.createImageBitmap;else globalThis.createImageBitmap=savedBitmap;
  }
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

// Synthetic fixture only: many separately labelled static geometry parts and
// their materials. No external files or application-specific archive.
function measuredSource(edit,n=142){
  return fixture(doc=>{
    delete doc.animations;
    doc.extensionsUsed=['KHR_lights_punctual','KHR_materials_emissive_strength'];
    doc.materials=Array.from({length:n},()=>({pbrMetallicRoughness:{baseColorFactor:[.6,.5,.4,1]}}));
    doc.meshes=Array.from({length:n},(_,i)=>({primitives:[{attributes:{POSITION:0},indices:1,material:i}]}));
    doc.nodes=Array.from({length:n},(_,i)=>({mesh:i,translation:[i,0,0]}));
    doc.scenes[0].nodes=doc.nodes.map((_,i)=>i);
    edit?.(doc);
  });
}
test('explicit measured static profile preserves original bytes and all geometry',async()=>{
  const bytes=measuredSource(),profile=MEASURED_STATIC_PROFILE;
  throws(()=>inspectLocalGlb(bytes),/extensions are not supported/);
  throws(()=>inspectLocalGlb(measuredSource(d=>delete d.extensionsUsed)),/materials budget/);
  const c=await createAssetCatalog([record(bytes)],{},profile);
  equal(assetCatalogProfile(c),profile);
  equal(c.metadata('sample').triangles,142);
  equal(c.metadata('sample').still,true);
  deepEqual(Buffer.from(c.read('sample')),bytes);
  const decoded=await loadAssetGlb(c,'sample');
  let meshes=0;decoded.scene.traverse(n=>{if(n.isMesh)meshes++;});
  equal(meshes,142);
  throws(()=>inspectLocalGlb(bytes,{nodes:141},profile),/nodes budget/);
  throws(()=>inspectLocalGlb(bytes,{vertices:425},profile),/geometry budget/);
  equal(inspectLocalGlb(measuredSource(d=>d.materials.push(...Array(370).fill({}))),{},profile).triangles,142);
  throws(()=>inspectLocalGlb(bytes,{},POSITION_MORPH_PROFILE),/extensions are not supported/);
  throws(()=>inspectLocalGlb(measuredSource(d=>d.materials.push(...Array(371).fill({}))),{},profile),/materials budget/);
});
test('explicit measured static profile rejects all extension payloads and references',async()=>{
  const profile=MEASURED_STATIC_PROFILE;
  for(const [edit,error] of [
    [d=>d.meshes[0].primitives[0].targets=[{POSITION:0}],/without morph targets/],
    [d=>d.extensionsUsed.push('KHR_texture_basisu'),/extension declaration/],
    [d=>d.extensionsUsed=['KHR_lights_punctual','KHR_lights_punctual'],/extension declaration/],
    [d=>d.extensionsRequired=['KHR_lights_punctual'],/required extension/],
    [d=>d.extensionsRequired='KHR_lights_punctual',/required extension/],
    [d=>d.nodes[0].extensions={KHR_lights_punctual:{light:0}},/extension content/],
    [d=>d.extensions={KHR_lights_punctual:{lights:[]}},/extension content/],
    [d=>d.nodes[0].extensionsUsed=['KHR_lights_punctual'],/extension content/],
    [d=>d.buffers[0].uri='external.bin',/references/],
    [d=>d.nodes[0].extras={url:'external'},/references/],
  ]){
    const bytes=measuredSource(edit);
    throws(()=>inspectLocalGlb(bytes,{},profile),error);
    await rejects(createAssetCatalog([record(bytes)],{},profile),error);
  }
  throws(()=>inspectLocalGlb(fixture(),{},profile),/measured source must be static/);
  throws(()=>inspectLocalGlb(skinnedTriangle(),{},profile),/measured source must be static/);
});
