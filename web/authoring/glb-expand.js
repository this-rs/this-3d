// Offline expansion of a GLB that was packed for the network, as gltfpack
// does it: buffer views compressed by meshopt, vertex numbers rounded to small
// integers, texture coordinates stretched by the material. The result is the
// same asset as a plain GLB, which is what admission takes, so no codec
// reaches a page. Whatever the file declares is held to the budget before a
// byte is decoded, and the file says which bytes it came from. Bytes in, bytes
// out, no file and no network.
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {ASSET_LIMITS} from '../src/asset-catalog.js';
import {plain,readGlb,writeGlb} from './glb-file.js';
export const GLB_EXPAND_FORMAT='this.glb-expand/1';
/** The extensions that are gone from the result. Any other is carried through, and refused at admission. */
export const GLB_EXPANDED=Object.freeze(['EXT_meshopt_compression','KHR_meshopt_compression','KHR_mesh_quantization','KHR_texture_transform']);
const [EXT,KHR,,STRETCH]=GLB_EXPANDED;
const fail=message=>{throw new TypeError('GLB expand: '+message);};
const int=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const list=(x,name)=>x===undefined?[]:Array.isArray(x)&&x.length<=65536&&x.every(plain)?x:fail(name);
const item=(xs,index,name)=>int(index,0,xs.length-1)?xs[index]:fail(name);

// What each mode and filter works on, in bytes an element.
const STRIDES={ATTRIBUTES:n=>n%4===0&&n<=256,TRIANGLES:n=>n===2||n===4,INDICES:n=>n===2||n===4};
const FILTERS={NONE:()=>true,OCTAHEDRAL:n=>n===4||n===8,QUATERNION:n=>n===8,EXPONENTIAL:n=>n%4===0,COLOR:n=>n===4||n===8};
/** Where each buffer view is read: the file as it is, or a stream and the size it promises. Nothing is decoded here. */
function plan(json,binary,limit){
  const buffers=list(json.buffers,'buffers');
  if(!int(buffers[0]?.byteLength,1,binary.length)||buffers[0].uri!==undefined)fail('the first buffer is not the one of the file');
  let total=0;
  const spend=bytes=>{total+=bytes;if(total>limit)fail(`the file expands to more than ${limit} bytes`);};
  const range=({buffer,byteOffset=0,byteLength},name)=>{
    if(buffer!==0||!int(byteOffset,0,buffers[0].byteLength)||!int(byteLength,1,buffers[0].byteLength-byteOffset))fail(name+' outside the file');
    return [byteOffset,byteOffset+byteLength];
  };
  return list(json.bufferViews,'buffer views').map((view,index)=>{
    const [codec,...more]=Object.keys(view.extensions??{}), name=`buffer view ${index}`;
    if(!codec){const source=range(view,name);spend(source[1]-source[0]);return {source};}
    const packed=view.extensions[codec];
    if(more.length||![EXT,KHR].includes(codec)||!plain(packed))fail(name+': unknown extension');
    const {mode,filter='NONE',count,byteStride:stride}=packed;
    if(!Object.hasOwn(STRIDES,mode)||!Object.hasOwn(FILTERS,filter)||(filter!=='NONE'&&mode!=='ATTRIBUTES')||(filter==='COLOR'&&codec===EXT)||
      !int(stride,1,256)||!STRIDES[mode](stride)||!FILTERS[filter](stride)||!int(count,1,limit)||(mode==='TRIANGLES'&&count%3))fail(name+': unknown layout');
    if(count*stride!==view.byteLength)fail(name+' does not have the size it declares');
    spend(count*stride);
    return {source:range(packed,name),codec,mode,filter,count,stride};
  });
}

const READ={5120:['getInt8',1,127],5121:['getUint8',1,255],5122:['getInt16',2,32767],5123:['getUint16',2,65535],5126:['getFloat32',4]};
const ELEMENTS={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
/** The numbers of an accessor, as glTF says a normalized integer stands for a fraction. `claim` hears of their size first. */
function numbers(accessor,view,claim){
  const [read,size,whole]=READ[accessor.componentType]??fail('accessor component'), width=ELEMENTS[accessor.type]??fail('accessor type');
  const {byteOffset=0,count,normalized=false}=accessor, stride=view.stride??size*width;
  if(accessor.sparse!==undefined||(normalized&&!whole)||!int(byteOffset,0,view.data.length)||!int(count,1,view.data.length)||stride<size*width||byteOffset+(count-1)*stride+size*width>view.data.length)fail('accessor outside its view');
  claim(4*count*width);
  const data=new DataView(view.data.buffer,view.data.byteOffset,view.data.byteLength), out=new Float32Array(count*width);
  for(let i=0;i<count;i++)for(let k=0;k<width;k++){
    const value=data[read](byteOffset+i*stride+k*size,true);
    out[i*width+k]=normalized?Math.max(value/whole,-1):value;
  }
  return out;
}
const unit=(values,width,length)=>{
  for(let i=0;i<values.length;i+=width){
    const norm=Math.hypot(...values.subarray(i,i+length));
    if(norm>0)for(let k=0;k<length;k++)values[i+k]/=norm;
  }
};
// Every place a core material names a texture.
const slots=material=>[material.pbrMetallicRoughness?.baseColorTexture,material.pbrMetallicRoughness?.metallicRoughnessTexture,
  material.normalTexture,material.occlusionTexture,material.emissiveTexture].filter(plain);

/** How a material stretches each set of coordinates: one way a set, or it cannot be written into the vertices. */
function stretches(material){
  const sets=new Map();
  for(const slot of slots(material)){
    const {offset=[0,0],scale=[1,1],rotation=0,texCoord=slot.texCoord??0}=slot.extensions?.[STRETCH]??{};
    if(![offset,scale].every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(Number.isFinite))||rotation!==0||!int(texCoord,0,7))fail('a turned or malformed texture transform');
    const stretch=[...offset,...scale], known=sets.get(texCoord);
    if(known&&known.some((value,k)=>value!==stretch[k]))fail('two textures of a material stretch the same coordinates in two ways');
    sets.set(texCoord,stretch);
  }
  return sets;
}
function flatten(material){
  const copy=structuredClone(material);
  for(const slot of slots(copy)){
    const {texCoord}=slot.extensions?.[STRETCH]??{};
    if(texCoord!==undefined)slot.texCoord=texCoord;
    strip(slot);
  }
  return copy;
}
/** Takes the four extensions off a part of the file, and keeps the others for admission to judge. */
function strip(part){
  if(!plain(part.extensions))return;
  const kept=Object.entries(part.extensions).filter(([name])=>!GLB_EXPANDED.includes(name));
  if(kept.length)part.extensions=Object.fromEntries(kept);else delete part.extensions;
}

/**
 * Give back a packed GLB as a plain one: same scene, same names, same
 * triangles, the vertices as the packing rounded them. A file that uses none
 * of `GLB_EXPANDED` is returned untouched. `decodedBytes` bounds what the
 * result may hold, and can only be lowered.
 */
export async function expandGlb(bytes,{decodedBytes=ASSET_LIMITS.decodedBytes,decoder=MeshoptDecoder}={}){
  if(!int(decodedBytes,1,ASSET_LIMITS.decodedBytes))fail('decodedBytes must be 1 to '+ASSET_LIMITS.decodedBytes);
  const {json,binary}=readGlb(bytes,fail);
  const used=Array.isArray(json.extensionsUsed)?json.extensionsUsed:[], removed=GLB_EXPANDED.filter(name=>used.includes(name));
  const report={format:GLB_EXPAND_FORMAT,changed:false,removed,streams:0,rewritten:0};
  if(!removed.length)return {bytes,report};
  if(json.extras!==undefined&&!plain(json.extras))fail('extras');
  const planned=plan(json,binary,decodedBytes);
  // Only now is anything decoded, each stream into exactly what it promised.
  await decoder.ready;
  const views=planned.map(({source,codec,mode,filter,count,stride},index)=>{
    const data=binary.subarray(...source);
    if(!codec)return {data,stride:json.bufferViews[index].byteStride};
    const out=new Uint8Array(count*stride);
    try{decoder.decodeGltfBuffer(out,count,stride,data,mode,filter);}catch(error){fail(`buffer view ${index}: ${error.message}`);}
    report.streams++;
    return {data:out,stride:json.bufferViews[index].byteStride};
  });
  const accessors=list(json.accessors,'accessors'), written=[], rewrites=new Map();
  let room=decodedBytes-views.reduce((sum,{data})=>sum+data.length,0);
  /** The accessor that holds the same numbers as plain floats, made once for each way they are asked for. */
  function plainly(index,{length=0,stretch}={}){
    const accessor=item(accessors,index,'accessor index');
    if(accessor.componentType===5126&&!stretch)return index;
    const key=[index,length,stretch].join('/');
    if(!rewrites.has(key)){
      const claim=bytes=>{room-=bytes;if(room<0)fail(`the file expands to more than ${decodedBytes} bytes`);};
      const values=numbers(accessor,item(views,accessor.bufferView,'accessor view'),claim), width=ELEMENTS[accessor.type];
      if(length)unit(values,width,length);
      if(stretch)for(let i=0;i<values.length;i++)values[i]=stretch[i%2]+values[i]*stretch[2+i%2];
      const bound=pick=>Array.from({length:width},(_,k)=>{let best=values[k];for(let i=k;i<values.length;i+=width)best=pick(best,values[i]);return best;});
      const {normalized:_,byteOffset:__,...rest}=accessor;
      written.push({...rest,bufferView:views.length,componentType:5126,min:bound(Math.min),max:bound(Math.max)});
      views.push({data:new Uint8Array(values.buffer),target:json.bufferViews[accessor.bufferView].target});
      rewrites.set(key,accessors.length+written.length-1);
      report.rewritten++;
    }
    return rewrites.get(key);
  }
  const materials=list(json.materials,'materials'), stretched=materials.map(stretches);
  const meshes=list(json.meshes,'meshes').map(mesh=>({...mesh,primitives:list(mesh.primitives,'primitives').map(primitive=>{
    if(!plain(primitive.attributes))fail('attributes');
    const sets=primitive.material===undefined?new Map():item(stretched,primitive.material,'material');
    const attributes=Object.fromEntries(Object.entries(primitive.attributes).map(([name,index])=>{
      if(name==='POSITION')return [name,plainly(index)];
      if(name==='NORMAL'||name==='TANGENT')return [name,plainly(index,{length:3})];
      const set=/^TEXCOORD_(\d)$/.exec(name), stretch=set&&sets.get(Number(set[1]));
      return [name,set?plainly(index,stretch&&stretch.some((value,k)=>value!==(k<2?0:1))?{stretch}:{}):index];
    }));
    const targets=primitive.targets===undefined?{}:{targets:list(primitive.targets,'morph targets').map(target=>
      Object.fromEntries(Object.entries(target).map(([name,index])=>[name,plainly(index)])))};
    return {...primitive,attributes,...targets};
  })}));
  const animations=list(json.animations,'animations').map(animation=>{
    const samplers=list(animation.samplers,'samplers').map(sampler=>({...sampler}));
    for(const {sampler,target} of list(animation.channels,'channels')){
      const track=item(samplers,sampler,'sampler');
      track.output=plainly(track.output,target?.path==='rotation'?{length:4}:{});
    }
    return {...animation,samplers};
  });
  return {bytes:await assemble(),report:{...report,changed:true}};

  /** Only what is still used is written, each view after the one before it. */
  async function assemble(){
    const out={...json,buffers:[],bufferViews:[],accessors:[],...(json.materials?{materials:materials.map(flatten)}:{}),meshes,...(json.animations?{animations}:{})};
    const all=[...accessors,...written], kept=new Map(), placed=new Map(), parts=[];
    let size=0;
    const place=index=>{
      if(!placed.has(index)){
        const {data,stride,target=json.bufferViews[index]?.target}=item(views,index,'view index');
        placed.set(index,out.bufferViews.length);
        out.bufferViews.push({buffer:0,byteOffset:size,byteLength:data.length,...(stride===undefined?{}:{byteStride:stride}),...(target===undefined?{}:{target})});
        parts.push([size,data]);size+=(data.length+3)&~3;
      }
      return placed.get(index);
    };
    const keep=index=>{
      if(!kept.has(index)){
        const accessor=item(all,index,'accessor index');
        kept.set(index,out.accessors.length);
        out.accessors.push({...accessor,...(accessor.bufferView===undefined?{}:{bufferView:place(accessor.bufferView)})});
      }
      return kept.get(index);
    };
    const over=object=>Object.fromEntries(Object.entries(object).map(([name,index])=>[name,keep(index)]));
    out.meshes=meshes.map(mesh=>({...mesh,primitives:mesh.primitives.map(primitive=>({...primitive,attributes:over(primitive.attributes),
      ...(primitive.indices===undefined?{}:{indices:keep(primitive.indices)}),...(primitive.targets?{targets:primitive.targets.map(over)}:{})}))}));
    if(json.skins)out.skins=list(json.skins,'skins').map(skin=>({...skin,...(skin.inverseBindMatrices===undefined?{}:{inverseBindMatrices:keep(skin.inverseBindMatrices)})}));
    if(json.animations)out.animations=animations.map(animation=>({...animation,samplers:animation.samplers.map(sampler=>({...sampler,input:keep(sampler.input),output:keep(sampler.output)}))}));
    if(json.images)out.images=list(json.images,'images').map(image=>({...image,...(image.bufferView===undefined?{}:{bufferView:place(image.bufferView)})}));
    for(const name of ['extensionsUsed','extensionsRequired']){
      const left=(Array.isArray(json[name])?json[name]:[]).filter(extension=>!GLB_EXPANDED.includes(extension));
      if(left.length)out[name]=left;else delete out[name];
    }
    const digest=await crypto.subtle.digest('SHA-256',bytes), sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    out.extras={...json.extras,'this.expand':{format:GLB_EXPAND_FORMAT,removed,sha256}};
    out.buffers=[{byteLength:size}];
    const packed=new Uint8Array(size);
    for(const [offset,data] of parts)packed.set(data,offset);
    return writeGlb(out,packed);
  }
}
