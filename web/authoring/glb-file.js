// The container of a binary glTF 2 file: a header, one JSON chunk, at most one
// binary chunk. Its sizes are checked against each other and against bounds
// before anything is decoded. Then the numbers of its accessors, and a file
// again with only what its document still uses. Internal to the offline steps,
// which say in `fail` whose refusal it is.
const MAGIC=0x46546c67, JSON_CHUNK=0x4e4f534a, BIN_CHUNK=0x004e4942;
const MAX_BYTES=64<<20, MAX_JSON=8<<20;
export const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);

export function readGlb(bytes,fail){
  if(!(bytes instanceof Uint8Array))fail('bytes must be a Uint8Array');
  // Sizes are checked against the header before anything is decoded.
  if(bytes.length<20||bytes.length>MAX_BYTES)fail(`size ${bytes.length} outside 20..${MAX_BYTES} bytes`);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(view.getUint32(0,true)!==MAGIC||view.getUint32(4,true)!==2)fail('not a binary glTF 2 file');
  if(view.getUint32(8,true)!==bytes.length)fail('declared length differs from the bytes given');
  const jsonLength=view.getUint32(12,true);
  if(view.getUint32(16,true)!==JSON_CHUNK||jsonLength>MAX_JSON||jsonLength%4||20+jsonLength>bytes.length)fail('JSON chunk');
  let binary=new Uint8Array(0);
  const after=20+jsonLength;
  if(after!==bytes.length){
    if(after+8>bytes.length)fail('truncated chunk header');
    const length=view.getUint32(after,true);
    if(view.getUint32(after+4,true)!==BIN_CHUNK||length%4||after+8+length!==bytes.length)fail('expected one binary chunk and nothing after it');
    binary=bytes.subarray(after+8,after+8+length);
  }
  let json;
  try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(20,after)));}catch{fail('JSON chunk is not valid UTF-8 JSON');}
  if(!plain(json)||json.asset?.version!=='2.0')fail('asset.version must be "2.0"');
  return {json,binary};
}

export function writeGlb(json,binary){
  const text=new TextEncoder().encode(JSON.stringify(json)), padded=(text.length+3)&~3;
  const out=new Uint8Array(20+padded+(binary.length?8+binary.length:0)), view=new DataView(out.buffer);
  view.setUint32(0,MAGIC,true);view.setUint32(4,2,true);view.setUint32(8,out.length,true);
  view.setUint32(12,padded,true);view.setUint32(16,JSON_CHUNK,true);
  out.fill(0x20,20,20+padded);out.set(text,20);
  if(binary.length){
    view.setUint32(20+padded,binary.length,true);view.setUint32(24+padded,BIN_CHUNK,true);
    out.set(binary,28+padded);
  }
  return out;
}

const int=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const READ={5120:['getInt8',1,127],5121:['getUint8',1,255],5122:['getInt16',2,32767],5123:['getUint16',2,65535],5126:['getFloat32',4]};
export const ELEMENTS=Object.freeze({SCALAR:1,VEC2:2,VEC3:3,VEC4:4});
/**
 * The numbers of an accessor, as glTF says a normalized integer stands for a fraction. `view` is `{data, stride}`; `claim` hears
 * of their size first.
 */
export function numbersOf(accessor,view,fail,claim=()=>{}){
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

/**
 * A document with only what it still uses: `views`, each `{data, stride, target}`, and the `accessors` over them, that its meshes,
 * skins, clips and images name by index. Each view comes after the one before it, in the order in which they are first used.
 */
export function gatherGlb(json,views,accessors,fail){
  const listed=(name,xs=json[name])=>xs===undefined?[]:Array.isArray(xs)&&xs.every(plain)?xs:fail(name);
  const item=(xs,index,name)=>int(index,0,xs.length-1)?xs[index]:fail(name);
  const out={...json,buffers:[],bufferViews:[],accessors:[]}, kept=new Map(), placed=new Map(), parts=[];
  let size=0;
  const place=index=>{
    if(!placed.has(index)){
      const {data,stride,target}=item(views,index,'view index');
      placed.set(index,out.bufferViews.length);
      out.bufferViews.push({buffer:0,byteOffset:size,byteLength:data.length,...(stride===undefined?{}:{byteStride:stride}),...(target===undefined?{}:{target})});
      parts.push([size,data]);size+=(data.length+3)&~3;
    }
    return placed.get(index);
  };
  const keep=index=>{
    if(!kept.has(index)){
      const accessor=item(accessors,index,'accessor index');
      kept.set(index,out.accessors.length);
      out.accessors.push({...accessor,...(accessor.bufferView===undefined?{}:{bufferView:place(accessor.bufferView)})});
    }
    return kept.get(index);
  };
  const over=object=>Object.fromEntries(Object.entries(object).map(([name,index])=>[name,keep(index)]));
  out.meshes=listed('meshes').map(mesh=>({...mesh,primitives:mesh.primitives.map(primitive=>({...primitive,attributes:over(primitive.attributes),
    ...(primitive.indices===undefined?{}:{indices:keep(primitive.indices)}),...(primitive.targets?{targets:primitive.targets.map(over)}:{})}))}));
  if(json.skins)out.skins=listed('skins').map(skin=>({...skin,...(skin.inverseBindMatrices===undefined?{}:{inverseBindMatrices:keep(skin.inverseBindMatrices)})}));
  if(json.animations)out.animations=listed('animations').map(animation=>({...animation,samplers:animation.samplers.map(sampler=>({...sampler,input:keep(sampler.input),output:keep(sampler.output)}))}));
  if(json.images)out.images=listed('images').map(image=>({...image,...(image.bufferView===undefined?{}:{bufferView:place(image.bufferView)})}));
  out.buffers=[{byteLength:size}];
  const binary=new Uint8Array(size);
  for(const [offset,data] of parts)binary.set(data,offset);
  return {document:out,binary};
}
