/** Host-only, network-free GLB profile. See Khronos' glTF 2.0 binary format. */
import {declared,levelsAreThere,measureAsset} from './asset-card.js';
import {motionOf,requireSameMotion} from './asset-motion.js';
export {assetLevels,placeAsset} from './asset-card.js';

export const ASSET_LIMITS=Object.freeze({
  bytes:8*1024*1024,jsonBytes:256*1024,assets:128,catalogBytes:32*1024*1024,
  nodes:512,accessors:1024,bufferViews:1024,vertices:120_000,triangles:160_000,
  decodedBytes:48*1024*1024,images:16,imageSide:2048,texturePixels:8*1024*1024,
  clips:32,animationKeys:100_000,
});
const COMPONENT={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const ELEMENT={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
const ID=/^[a-z0-9][a-z0-9._-]{0,62}$/;
const HEX=/^[a-f0-9]{64}$/;
const CATALOGS=new WeakMap();
export const POSITION_MORPH_PROFILE='three-position-morph';
// Explicit static source profile for measured assemblies. Native Places
// exports declare these known names even when no extension is present.
export const MEASURED_STATIC_PROFILE='measured-static-native';
const UNUSED_DECLARATIONS=new Set(['KHR_lights_punctual','KHR_materials_emissive_strength']);
// A mesh rounded to 16-bit steps moves by whole steps, and its node gives them their size.
const MAX_TARGETS=8, MAX_POSITION_DELTA=1<<16;
// Brand means each private byte snapshot passed inspect(): catalog options
// can only lower ASSET_LIMITS, and read() can return only independent copies.
export const isAssetCatalog=value=>CATALOGS.has(value);
export const assetCatalogProfile=value=>CATALOGS.get(value);
function morphProfile(profile){
  if(profile!==undefined&&profile!==POSITION_MORPH_PROFILE&&profile!==MEASURED_STATIC_PROFILE)fail('unknown asset profile');
  return profile===POSITION_MORPH_PROFILE;
}
function morphWeights(value,count){
  if(value!==undefined&&(!Array.isArray(value)||!count||value.length!==count||
     !value.every(n=>Number.isFinite(n)&&n>=0&&n<=1)))fail('invalid POSITION morph weights');
}
export const isAssetId=value=>typeof value==='string'&&ID.test(value);
const fail=message=>{throw new TypeError('GLB: '+message)};
const int=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const object=(x,name)=>{if(!x||typeof x!=='object'||Array.isArray(x))fail('expected '+name);return x};
function list(x,max,name){
  if(x===undefined)return [];
  if(!Array.isArray(x)||x.length>max)fail(name+' budget or wrong type');
  return x;
}
function item(xs,index,name){
  if(!int(index,0,xs.length-1))fail('invalid '+name+' index');
  return xs[index];
}
function numberArray(x,len,name){
  if(x!==undefined&&(!Array.isArray(x)||x.length!==len||!x.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e6)))fail('invalid '+name);
}
function options(overrides={}){
  const out={...ASSET_LIMITS};
  for(const [k,v] of Object.entries(overrides)){
    if(!Object.hasOwn(out,k)||!int(v,1,out[k]))fail('invalid limit '+k);
    out[k]=v;
  }
  return out;
}
function bytesOf(input,limit){
  const type=input instanceof Uint8Array||input instanceof ArrayBuffer;
  if(!type||!int(input.byteLength,20,limit))fail('byte budget or wrong buffer type');
  return input instanceof Uint8Array?input:new Uint8Array(input);
}

function chunks(bytes,limits){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u=i=>view.getUint32(i,true);
  if(u(0)!==0x46546c67||u(4)!==2||u(8)!==bytes.length)fail('invalid GLB 2.0 header');
  const jsonLength=u(12);
  if(!int(jsonLength,4,limits.jsonBytes)||jsonLength%4!==0||u(16)!==0x4e4f534a||
     20+jsonLength+8>bytes.length)fail('invalid JSON chunk or JSON budget');
  let doc;
  try{doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(20,20+jsonLength)));}
  catch{fail('invalid JSON');}
  const offset=20+jsonLength, binLength=u(offset);
  if(binLength%4!==0||u(offset+4)!==0x004e4942||offset+8+binLength!==bytes.length)fail('expected one embedded BIN chunk');
  return {doc:object(doc,'root object'),bin:bytes.subarray(offset+8)};
}

// The first profile accepts core triangle meshes, transforms, joints/skins,
// embedded PNGs and TRS clips. No external resources, alternate decoders or
// custom glTF extensions are resolved. It is not a general glTF conformance checker.
function rejectReferences(root,allowUnused){
  const pending=[root];
  for(let seen=0;pending.length;seen++){
    if(seen>100_000)fail('metadata structure budget');
    const value=pending.pop();
    if(value===null||typeof value!=='object')continue;
    for(const [k,v] of Object.entries(value)){
      if(k==='uri'||k==='url')fail('resource references are not allowed');
      if(allowUnused&&value===root&&k==='extensionsUsed'){
        if(!Array.isArray(v)||v.length>2||new Set(v).size!==v.length||!v.every(x=>UNUSED_DECLARATIONS.has(x)))fail('unexpected native extension declaration');
        continue;
      }
      if(allowUnused&&['extensions','extensionsUsed','extensionsRequired'].includes(k)){
        if(k==='extensions'&&v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===0)continue;
        if(k==='extensionsRequired'&&value===root&&Array.isArray(v)&&v.length===0)continue;
        fail('native extension content or required extension is not supported');
      }
      if(['extensions','extensionsUsed','extensionsRequired'].includes(k)&&
         v!==null&&typeof v==='object'&&Object.keys(v).length)fail('extensions are not supported');
      if(v&&typeof v==='object')pending.push(v);
    }
  }
}

function inspect(bytes,limits,allowMorph,allowUnused=false){
  const {doc,bin}=chunks(bytes,limits);
  rejectReferences(doc,allowUnused);
  if(allowUnused&&(list(doc.animations,limits.clips,'clips').length||list(doc.skins,32,'skins').length))fail('measured source must be static');
  if(doc.asset?.version!=='2.0')fail('expected glTF 2.0 asset');
  const buffers=list(doc.buffers,1,'buffers');
  const declared=buffers[0]?.byteLength;
  if(buffers.length!==1||!int(declared,1,bin.length)||bin.length-declared>3)fail('invalid embedded buffer');
  const views=list(doc.bufferViews,limits.bufferViews,'buffer views').map(v=>{
    object(v,'buffer view');const offset=v.byteOffset??0;
    if(v.buffer!==0||!int(offset,0,declared)||!int(v.byteLength,1,declared-offset))fail('invalid buffer view bounds');
    if(v.byteStride!==undefined&&(!int(v.byteStride,4,252)||v.byteStride%4))fail('invalid buffer stride');
    return {...v,offset};
  });
  const reader=new DataView(bin.buffer,bin.byteOffset,bin.byteLength);
  let decodedBytes=0;
  const accessors=list(doc.accessors,limits.accessors,'accessors').map(a=>{
    object(a,'accessor');
    if(a.sparse!==undefined)fail('sparse accessors are not supported');
    const view=item(views,a.bufferView,'accessor view');
    const component=COMPONENT[a.componentType],elements=ELEMENT[a.type];
    if(!component||!elements||!int(a.count,1,limits.decodedBytes))fail('invalid accessor layout');
    if(a.type==='MAT4'&&a.componentType!==5126)fail('matrix accessors require floats');
    const element=component*elements,offset=a.byteOffset??0,stride=view.byteStride??element;
    if(!int(offset,0,view.byteLength)||offset%component||((view.offset+offset)%component)||
       stride<element||offset+(a.count-1)*stride+element>view.byteLength)fail('accessor exceeds view');
    decodedBytes+=a.count*element;
    if(decodedBytes>limits.decodedBytes)fail('decoded attribute budget');
    for(const bounds of [a.min,a.max]){
      if(bounds!==undefined&&(!Array.isArray(bounds)||bounds.length!==elements||
         !bounds.every(Number.isFinite)))fail('invalid accessor bounds');
    }
    // Scan the decoded elements, not padding or adjacent interleaved attributes.
    // The total work is bounded by the aggregate decoded-byte budget above.
    if(a.componentType===5126){
      for(let i=0,start=view.offset+offset;i<a.count;i++,start+=stride){
        for(let j=0;j<elements;j++){
          if(!Number.isFinite(reader.getFloat32(start+4*j,true)))fail('non-finite float accessor value');
        }
      }
    }
    return {...a,offset,view,stride};
  });
  const images=list(doc.images,limits.images,'images');
  let texturePixels=0;
  for(const image of images){
    if(image?.mimeType!=='image/png')fail('only embedded PNG images are supported');
    const {offset,byteLength}=item(views,image.bufferView,'image view');
    if(byteLength<33)fail('invalid PNG header');
    const png=new DataView(bin.buffer,bin.byteOffset+offset,byteLength);
    if(png.getUint32(0)!==0x89504e47||png.getUint32(4)!==0x0d0a1a0a||
       png.getUint32(8)!==13||png.getUint32(12)!==0x49484452)fail('invalid PNG header');
    const w=png.getUint32(16),h=png.getUint32(20);
    if(!int(w,1,limits.imageSide)||!int(h,1,limits.imageSide))fail('image dimensions exceed budget');
    texturePixels+=w*h;if(texturePixels>limits.texturePixels)fail('texture pixel budget');
  }
  for(const texture of list(doc.textures,64,'textures'))item(images,texture?.source,'texture image');
  const materials=list(doc.materials,allowUnused?512:128,'materials');
  let vertices=0,triangles=0,primitives=0,declaredPrimitives=0,morphBytes=0;
  const maxIndex=new Map(), checkedMorphs=new Set(), morphCounts=[];
  const meshes=list(doc.meshes,256,'meshes').map(m=>{
    const ps=list(m?.primitives,128,'primitives');
    if(!ps.length)fail('empty mesh');
    declaredPrimitives+=ps.length;if(declaredPrimitives>512)fail('primitive budget');
    const count=allowMorph?list(ps[0]?.targets,MAX_TARGETS,'morph targets').length:0;
    morphCounts.push(count);
    if(allowMorph){
      morphWeights(m.weights,count);
      if(count){
        const names=m.extras?.targetNames;
        if(!Array.isArray(names)||names.length!==count||!names.every(isAssetId)||new Set(names).size!==count)
          fail('POSITION morph targets need unique names');
      }
    }
    return ps.map(p=>{
      object(p,'primitive');
      if((p.mode??4)!==4||(!allowMorph&&p.targets!==undefined))
        fail('only triangle meshes without morph targets are supported');
      const attributes=object(p.attributes,'attributes');
      if(Object.keys(attributes).length>12)fail('attribute budget');
      const pos=item(accessors,attributes.POSITION,'POSITION');
      if(pos.type!=='VEC3'||pos.componentType!==5126)fail('expected float POSITION VEC3');
      if(allowMorph){
        const targets=list(p.targets,MAX_TARGETS,'morph targets');
        if(targets.length!==count||(p.targets!==undefined&&!count))fail('inconsistent POSITION morph target count');
        for(const target of targets){
          object(target,'morph target');
          if(Object.keys(target).length!==1||!Object.hasOwn(target,'POSITION'))fail('only POSITION morph targets are supported');
          const a=item(accessors,target.POSITION,'morph POSITION');
          if(a.type!=='VEC3'||a.componentType!==5126||a.count!==pos.count||a.normalized===true||
             !a.min||!a.max)fail('invalid morph POSITION accessor');
          if(!checkedMorphs.has(target.POSITION)){
            const lo=[Infinity,Infinity,Infinity], hi=[-Infinity,-Infinity,-Infinity];
            for(let i=0,offset=a.view.offset+a.offset;i<a.count;i++,offset+=a.stride){
              for(let j=0;j<3;j++){
                const v=reader.getFloat32(offset+j*4,true);
                if(Math.abs(v)>MAX_POSITION_DELTA)fail('POSITION morph displacement budget');
                lo[j]=Math.min(lo[j],v);hi[j]=Math.max(hi[j],v);
              }
            }
            if(lo.some((v,i)=>v!==Math.fround(a.min[i])||hi[i]!==Math.fround(a.max[i])))
              fail('inconsistent POSITION morph bounds');
            checkedMorphs.add(target.POSITION);
          }
        }
      }
      for(const i of Object.values(attributes))if(item(accessors,i,'attribute').count!==pos.count)fail('attribute count mismatch');
      if(p.material!==undefined)item(materials,p.material,'material');
      let indexCount=pos.count;
      if(p.indices!==undefined){
        const index=item(accessors,p.indices,'index accessor');
        if(index.type!=='SCALAR'||![5121,5123,5125].includes(index.componentType)||index.view.byteStride!==undefined)
          fail('invalid triangle index accessor');
        indexCount=index.count;
        if(indexCount>limits.triangles*3)fail('triangle budget');
        if(!maxIndex.has(p.indices)){
          let highest=0;
          for(let i=0,offset=index.view.offset+index.offset;i<indexCount;i++,offset+=index.stride){
            const n=index.componentType===5121?reader.getUint8(offset):index.componentType===5123?
              reader.getUint16(offset,true):reader.getUint32(offset,true);
            highest=Math.max(highest,n);
          }
          maxIndex.set(p.indices,highest);
        }
        if(maxIndex.get(p.indices)>=pos.count)fail('triangle index out of bounds');
      }
      if(indexCount%3||indexCount<3)fail('invalid triangle count');
      const jointSets=Object.entries(attributes).filter(([name])=>/^JOINTS_\d+$/.test(name));
      return {vertices:pos.count,triangles:indexCount/3,morphBytes:12*pos.count*count,jointSets,
        uvs:attributes.TEXCOORD_0!==undefined,colors:attributes.COLOR_0!==undefined,still:!jointSets.length&&!count};
    });
  });
  const nodes=list(doc.nodes,limits.nodes,'nodes'), parents=new Map();
  // Whether all that shows has texture coordinates, and colours; and whether nothing of it ever moves by itself.
  let uvs=true,colors=true,still=true;
  for(const [index,node] of nodes.entries()){
    object(node,'node');
    for(const [key,n] of [['matrix',16],['translation',3],['rotation',4],['scale',3]])numberArray(node[key],n,key);
    if(allowMorph)morphWeights(node.weights,morphCounts[node.mesh]);
    if(node.mesh!==undefined){
      for(const p of item(meshes,node.mesh,'node mesh')){
        vertices+=p.vertices;triangles+=p.triangles;primitives++;
        morphBytes+=p.morphBytes;
        uvs&&=p.uvs;colors&&=p.colors;still&&=p.still;
        if(morphBytes>limits.decodedBytes)fail('instantiated POSITION morph budget');
        if(vertices>limits.vertices||triangles>limits.triangles)fail('instantiated geometry budget');
      }
    }
    for(const child of list(node.children,limits.nodes,'children')){
      item(nodes,child,'child');
      if(parents.has(child))fail('node has multiple parents');
      parents.set(child,index);
    }
  }
  nodes.forEach((_,index)=>{
    const seen=new Set();
    for(let i=index;i!==undefined;i=parents.get(i)){
      if(seen.size===32||seen.has(i))fail('cyclic or too deep node graph');
      seen.add(i);
    }
  });
  const scenes=list(doc.scenes,1,'scenes');
  if(scenes.length!==1||(doc.scene??0)!==0)fail('expected one scene');
  const roots=new Set();
  for(const i of list(scenes[0]?.nodes,limits.nodes,'scene roots')){
    item(nodes,i,'scene root');if(parents.has(i)||roots.has(i))fail('invalid scene root');
    roots.add(i);
  }
  const reachable=[...roots];
  let visibleGeometry=false;
  while(reachable.length){
    const n=nodes[reachable.pop()];
    visibleGeometry||=n.mesh!==undefined;
    reachable.push(...(n.children??[]));
  }
  if(!visibleGeometry||!primitives)fail('empty render geometry');
  const skins=list(doc.skins,32,'skins');
  for(const skin of skins){
    object(skin,'skin');
    const joints=list(skin.joints,128,'joints');
    if(!joints.length||new Set(joints).size!==joints.length)fail('skin needs unique joints');
    for(const i of joints)item(nodes,i,'joint');
    if(skin.skeleton!==undefined)item(nodes,skin.skeleton,'skeleton');
    if(skin.inverseBindMatrices!==undefined){
      const a=item(accessors,skin.inverseBindMatrices,'inverse bind matrices');
      if(a.type!=='MAT4'||a.count!==joints.length)fail('invalid inverse bind matrices');
    }
  }
  // An accessor can be shared by multiple mesh primitives and nodes, but a
  // joint slot indexes each using skin's own array, not the global nodes.
  const maxJoint=new Map();
  for(const node of nodes){
    if(node.skin===undefined)continue;
    const skin=item(skins,node.skin,'skin');
    for(const {jointSets} of item(meshes,node.mesh,'skinned node mesh')){
      if(!jointSets.some(([name])=>name==='JOINTS_0'))fail('skinned mesh needs JOINTS_0');
      for(const [,index] of jointSets){
        if(!maxJoint.has(index)){
          const a=accessors[index];
          if(a.type!=='VEC4'||![5121,5123].includes(a.componentType)||a.normalized===true)
            fail('invalid joint accessor');
          const component=COMPONENT[a.componentType];
          let highest=0;
          for(let i=0,start=a.view.offset+a.offset;i<a.count;i++,start+=a.stride){
            for(let j=0;j<4;j++){
              const offset=start+j*component;
              highest=Math.max(highest,component===1?reader.getUint8(offset):reader.getUint16(offset,true));
            }
          }
          maxJoint.set(index,highest);
        }
        if(maxJoint.get(index)>=skin.joints.length)fail('joint index out of bounds for using skin');
      }
    }
  }
  const names=new Set(),checkedTimes=new Set(),checkedWeights=new Set();let animationKeys=0;
  for(const animation of list(doc.animations,limits.clips,'clips')){
    if(typeof animation?.name!=='string'||!animation.name.trim()||animation.name.length>96||names.has(animation.name))
      fail('clips must be named and unique');
    names.add(animation.name);
    const samplers=list(animation.samplers,256,'animation samplers');
    if(!list(animation.channels,256,'animation channels').length)fail('a clip that moves nothing');
    for(const channel of list(animation.channels,256,'animation channels')){
      const s=item(samplers,channel?.sampler,'animation sampler');
      const a=item(accessors,s?.input,'animation input'), b=item(accessors,s?.output,'animation output');
      const path=channel.target?.path;
      const moved=item(nodes,channel.target?.node,'animation node');
      // One weight a target at each time: as many numbers as targets, in the order of the mesh.
      const targets=path==='weights'&&allowMorph?morphCounts[moved.mesh]??0:0;
      if(a.type!=='SCALAR'||a.componentType!==5126||b.componentType!==5126||
         !(targets?b.type==='SCALAR'&&b.count===a.count*targets:
           ['translation','rotation','scale'].includes(path)&&b.type===(path==='rotation'?'VEC4':'VEC3')&&a.count===b.count)||
         !['LINEAR','STEP'].includes(s.interpolation??'LINEAR'))fail('unsupported animation channel');
      animationKeys+=b.count;if(animationKeys>limits.animationKeys)fail('animation key budget');
      // The displacement budget of a target is for a weight of one: no clip goes beyond it.
      if(targets&&!checkedWeights.has(s.output)){
        for(let i=0,offset=b.view.offset+b.offset;i<b.count;i++,offset+=b.stride){
          const w=reader.getFloat32(offset,true);
          if(!(w>=0&&w<=1))fail('animated morph weight outside 0..1');
        }
        checkedWeights.add(s.output);
      }
      if(!checkedTimes.has(s.input)){
        let prev=-1;
        for(let i=0,offset=a.view.offset+a.offset;i<a.count;i++,offset+=a.stride){
          const t=reader.getFloat32(offset,true);
          if(!Number.isFinite(t)||t<0||t<=prev)fail('invalid or unordered animation time');
          prev=t;
        }
        checkedTimes.add(s.input);
      }
    }
  }
  if(allowUnused&&!still)fail('measured source must be static');
  return {bytes:bytes.byteLength,vertices,triangles,decodedBytes,texturePixels,clips:[...names],uvs,colors,still:still&&!names.size,...measureAsset({doc,nodes,roots,accessors,reader})};
}

export function inspectLocalGlb(input, limits={},profile){
  const bounded=options(limits);
  return inspect(bytesOf(input,bounded.bytes),bounded,morphProfile(profile),profile===MEASURED_STATIC_PROFILE);
}

export async function createAssetCatalog(records,limits={},profile){
  const bounded=options(limits),assets=new Map(),allowMorph=morphProfile(profile);
  let total=0;
  for(const record of list(records,bounded.assets,'assets')){
    const {id,sha256,license,provenance,bytes,collider,lod}=object(record,'asset record');
    if(!isAssetId(id)||assets.has(id)||typeof sha256!=='string'||!HEX.test(sha256)||
       typeof license!=='string'||!license.trim()||license.length>128||
       typeof provenance!=='string'||!provenance.trim()||provenance.length>512)fail('invalid asset manifest');
    const input=bytesOf(bytes,bounded.bytes);
    total+=input.byteLength;
    if(total>bounded.catalogBytes)fail('catalog byte budget');
    // Own a private copy before the asynchronous integrity check. Do not
    // retain references to mutable input or return catalog byte storage.
    const owned=Uint8Array.from(input);
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',owned)),b=>b.toString(16).padStart(2,'0')).join('');
    if(actual!==sha256)fail('asset hash mismatch');
    const statistics=inspect(owned,bounded,allowMorph,profile===MEASURED_STATIC_PROFILE);
    assets.set(id,{owned,metadata:{id,sha256,license,provenance,...statistics,...declared(id,{collider,lod})}});
  }
  levelsAreThere(new Map([...assets].map(([id,{metadata}])=>[id,metadata])));
  // What stands for one that moves is to move as it does: from further away it is the same play.
  const motion=id=>motionOf(assets.get(id).owned.slice().buffer);
  for(const [id,{metadata:{still,lod}}] of assets)if(lod&&!still)for(const {asset} of lod.levels){
    try{requireSameMotion(motion(id),motion(asset));}
    catch(error){fail('levels of '+id+': '+asset+' does not move as it does: '+error.message.replace(/^asset motion: /,''));}
  }
  const catalog=Object.freeze({
    list:()=>[...assets.values()].map(({metadata:{id,clips}})=>({id,clips:[...clips]})),
    metadata(id){const entry=assets.get(id);return entry?structuredClone(entry.metadata):undefined;},
    read(id){const entry=assets.get(id);if(!entry)fail('unknown asset ID');return entry.owned.slice().buffer;},
  });
  CATALOGS.set(catalog,profile);
  return catalog;
}
