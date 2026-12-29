import {skinThickness} from '../../../presentation/people-thickness.js';

const aligned=n=>Math.ceil(n/4)*4;

// Only read tightly packed, local accessors as written by the People export.
// Leave images, morph targets and all the original binary offsets intact.
export function bakeFace(lead,three){
  const bytes=lead.byteOffset%4?Buffer.from(lead):Buffer.from(lead.buffer,lead.byteOffset,lead.length);
  const bin=28+bytes.readUInt32LE(12);
  if(bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||
     bytes.readUInt32LE(8)!==bytes.length||bytes.readUInt32LE(16)!==0x4e4f534a||
     bin%4||bin>bytes.length||bytes.readUInt32LE(bin-4)!==0x004e4942)return lead;
  const size=bytes.readUInt32LE(bin-8);
  if(size%4||bin+size!==bytes.length)return lead;
  let doc;
  try{doc=JSON.parse(bytes.toString('utf8',20,bin-8));}
  catch{return lead;}
  const buffer=doc?.buffers?.[0];
  if(doc?.buffers?.length!==1||!buffer||buffer.uri!==undefined||
     !Number.isInteger(buffer.byteLength)||aligned(buffer.byteLength)!==size||
     !Array.isArray(doc.meshes)||!Array.isArray(doc.bufferViews)||!Array.isArray(doc.accessors))return lead;
  const face=doc.meshes.flatMap(m=>m?.primitives??[]).find(p=>doc.materials?.[p?.material]?.name==='face');
  if(!face?.attributes||face.attributes._SKINPATH!==undefined||(face.mode??4)!==4)return lead;

  function read(id,width){
    const a=doc.accessors[id],view=doc.bufferViews[a?.bufferView];
    if(!view||view.buffer!==0||view.byteStride||a.sparse||a.normalized||
       !Number.isInteger(a.count)||a.count<=0||a.type!==(width===3?'VEC3':'SCALAR'))return;
    const Type=width===3?(a.componentType===5126?Float32Array:null):
      a.componentType===5123?Uint16Array:a.componentType===5125?Uint32Array:null;
    const start=view.byteOffset??0,offset=a.byteOffset??0;
    if(!Type||![start,offset,view.byteLength].every(n=>Number.isInteger(n)&&n>=0)||
       start+view.byteLength>buffer.byteLength||(start+offset)%Type.BYTES_PER_ELEMENT||
       offset+a.count*width*Type.BYTES_PER_ELEMENT>view.byteLength)return;
    return new three.BufferAttribute(new Type(bytes.buffer,bytes.byteOffset+bin+start+offset,a.count*width),width);
  }
  const position=read(face.attributes.POSITION,3),normal=read(face.attributes.NORMAL,3),index=read(face.indices,1);
  if(!position||normal?.count!==position.count||!index||index.count%3||
     index.array.some(i=>i>=position.count)||!position.array.every(Number.isFinite)||
     !normal.array.every(Number.isFinite))return lead;
  const byteLength=position.count*16;
  const bufferView=doc.bufferViews.push({buffer:0,byteOffset:size,byteLength,target:34962})-1;
  face.attributes._SKINPATH=doc.accessors.push({bufferView,componentType:5126,count:position.count,type:'VEC4'})-1;
  buffer.byteLength=size+byteLength;
  const json=Buffer.from(JSON.stringify(doc)),length=aligned(json.length),total=28+length+buffer.byteLength;
  if(total>32*1024*1024)return lead;
  const paths=skinThickness({attributes:{position,normal},index},three);
  const out=Buffer.alloc(total);
  bytes.copy(out,0,0,20);
  out.writeUInt32LE(total,8);
  out.writeUInt32LE(length,12);
  json.copy(out,20);
  out.fill(32,20+json.length,20+length);
  out.writeUInt32LE(buffer.byteLength,20+length);
  out.writeUInt32LE(0x004e4942,24+length);
  bytes.copy(out,28+length,bin);
  out.set(new Uint8Array(paths.buffer),28+length+size);
  return out;
}
