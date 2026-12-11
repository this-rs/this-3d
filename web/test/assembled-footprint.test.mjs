import {test} from 'node:test';
import {deepEqual, equal, rejects, throws} from 'node:assert/strict';
import {BufferAttribute,BufferGeometry,DataTexture,InterleavedBuffer,InterleavedBufferAttribute,
  Material,Mesh,MeshBasicMaterial,Scene,Texture} from 'three';
import {assembledFootprint} from '../src/assembled-footprint.js';
import {buildSceneV2WithAssets} from '../src/scene-v2.js';

test('footprint deduplicates geometry backing capacity, shared materials and shared texture images',()=>{
  const geometry=new BufferGeometry(),second=new BufferGeometry();
  const storage=new ArrayBuffer(256),interleave=new InterleavedBuffer(new Float32Array(storage,16,24),6);
  geometry.setAttribute('position',new InterleavedBufferAttribute(interleave,3,0));
  geometry.setAttribute('normal',new InterleavedBufferAttribute(interleave,3,3));
  second.setIndex(new BufferAttribute(new Uint16Array(storage,160,6),1));
  second.morphAttributes.position=[new BufferAttribute(new Float32Array(9),3)];
  const map=new DataTexture(new Uint8Array(24),2,3),clone=map.clone();
  const material=new MeshBasicMaterial({map}),other=new MeshBasicMaterial({map:clone});
  const scene=new Scene().add(new Mesh(geometry,material),new Mesh(geometry,material),new Mesh(second,[other,material]));
  deepEqual(assembledFootprint(scene,[],[]),{geometryBufferBytes:292,materials:2,textures:2,sourceTexels:6});
  map.image={width:2,height:0};
  throws(()=>assembledFootprint(scene,[],[]),/Unmeasurable assembled texture source/);
});

test('rejecting a procedural-only candidate disposes all owned allocations including unused authoring objects',async()=>{
  const source={version:'2',nodes:[{id:'p',primitive:{kind:'plane'}}],
    textures:[{id:'unreferenced',kind:'procedural',procedural:{type:'solid',color:'111111'}}],materials:[{id:'unused'}]};
  const counts=new Map();
  const protos=[BufferGeometry.prototype,Material.prototype,Texture.prototype];
  const originals=protos.map(proto=>proto.dispose);
  try{
    protos.forEach((proto,i)=>{proto.dispose=function(){
      counts.set(this,(counts.get(this)??0)+1);return originals[i].call(this);
    };});
    await rejects(buildSceneV2WithAssets(source,{limits:{sourceTexels:16383}}),/16384 > 16383/);
    equal(counts.size,4);
    equal([...counts.values()].every(count=>count===1),true);
    counts.clear();
    await rejects(buildSceneV2WithAssets(source,{limits:{textures:Infinity}}),/Invalid assembled scene limit/);
    equal(counts.size,0);
  }finally{protos.forEach((proto,i)=>{proto.dispose=originals[i];});}
});

test('resident scene limit admits only one concurrent candidate and releases its footprint once',async()=>{
  const {createAssembledSceneResidency}=await import('../src/scene-v2.js');
  const source={version:'2',nodes:[{id:'p',primitive:{kind:'plane'}}]};
  const residency=createAssembledSceneResidency({geometryBufferBytes:140});
  const contenders=await Promise.allSettled([1,2].map(()=>buildSceneV2WithAssets(source,{residency})));
  const successes=contenders.filter(r=>r.status==='fulfilled');
  try{
    equal(successes.length,1);
    equal(contenders.find(r=>r.status==='rejected').reason.message,'Resident assembly exceeds geometryBufferBytes: 280 > 140');
    deepEqual(residency.stats(),{views:1,...successes[0].value.footprint});
  }finally{for(const r of successes){r.value.dispose();r.value.dispose();}}
  deepEqual(residency.stats(),{views:0,geometryBufferBytes:0,materials:0,textures:0,sourceTexels:0});
  await rejects(buildSceneV2WithAssets(source,{residency:{stats(){}}}),/Invalid assembled scene residency handle/);
});

test('resident accounting deduplicates identity and releases only after last owner',async()=>{
  const {createAssembledSceneResidency,residencyAdmission}=await import('../src/assembled-residency.js');
  const residency=createAssembledSceneResidency({geometryBufferBytes:16,sourceTexels:4});
  const admit=residencyAdmission(residency),image={width:2,height:2},memory=new ArrayBuffer(16);
  const shared={geometryBufferBytes:new Map([[memory,16]]),materials:new Map(),textures:new Map(),sourceTexels:new Map([[image,4]])};
  const a=admit(shared),b=admit(shared);
  const expected={views:2,geometryBufferBytes:16,materials:0,textures:0,sourceTexels:4};
  deepEqual(residency.stats(),expected);
  throws(()=>admit({...shared,sourceTexels:new Map([[{...image},4]])}),/8 > 4/);
  deepEqual(residency.stats(),expected);
  a();a();
  deepEqual(residency.stats(),{...expected,views:1});
  b();
  deepEqual(residency.stats(),{...expected,views:0,geometryBufferBytes:0,sourceTexels:0});
});
