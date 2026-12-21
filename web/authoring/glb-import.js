// Offline import of a GLB authored in another unit or with another up axis.
// glTF itself is metres and +Y up; a file that is not says so here, once,
// before admission. Nothing is resampled: the scene's roots are placed under
// one node that carries the conversion, so vertices, skins and animations
// keep their own numbers. Bytes in, bytes out, no file and no network.
export const GLB_IMPORT_FORMAT='this.glb-import/1';
/** Metres per source unit. */
export const GLB_IMPORT_UNITS=Object.freeze({m:1,cm:.01,mm:.001,in:.0254,ft:.3048});
const MAGIC=0x46546c67, JSON_CHUNK=0x4e4f534a, BIN_CHUNK=0x004e4942;
const MAX_BYTES=64<<20, MAX_JSON=8<<20, MAX_NODES=65536;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const fail=message=>{throw new TypeError('GLB import: '+message);};

function read(bytes){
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

function write(json,binary){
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

/**
 * Declare the unit and up axis a GLB was authored in and get the same asset
 * in metres, +Y up. `{unit: 'm', up: 'y'}` returns the bytes given, untouched.
 * A file already converted is refused, as is one this profile cannot convert
 * without guessing (several scenes, no scene, an out-of-range root).
 */
export function importGlb(bytes,{unit='m',up='y'}={}){
  if(!Object.hasOwn(GLB_IMPORT_UNITS,unit))fail('unit must be one of '+Object.keys(GLB_IMPORT_UNITS).join(', '));
  if(up!=='y'&&up!=='z')fail('up must be "y" or "z"');
  const {json,binary}=read(bytes);
  const marker=json.extras?.['this.import'];
  const report={format:GLB_IMPORT_FORMAT,unit,up,scale:GLB_IMPORT_UNITS[unit],changed:false,roots:0};
  if(unit==='m'&&up==='y')return {bytes,report};
  if(marker!==undefined)fail('already imported as '+JSON.stringify(marker));
  if(json.extras!==undefined&&!plain(json.extras))fail('extras');
  const nodes=json.nodes, scenes=json.scenes;
  if(!Array.isArray(nodes)||!nodes.length||nodes.length>=MAX_NODES||!Array.isArray(scenes)||scenes.length!==1)fail('exactly one scene with nodes is supported');
  const roots=scenes[0]?.nodes;
  if(!Array.isArray(roots)||!roots.length||new Set(roots).size!==roots.length||roots.some(index=>!Number.isInteger(index)||index<0||index>=nodes.length))fail('scene roots');
  if(json.scene!==undefined&&json.scene!==0)fail('default scene');
  const s=report.scale;
  // Columns are the images of the source axes: Z up becomes Y up, and the old Y points to −Z.
  const matrix=up==='z'?[s,0,0,0, 0,0,-s,0, 0,s,0,0, 0,0,0,1]:[s,0,0,0, 0,s,0,0, 0,0,s,0, 0,0,0,1];
  const out={...json,
    nodes:[...nodes,{name:'this.import',children:[...roots],matrix}],
    scenes:[{...scenes[0],nodes:[nodes.length]}],
    extras:{...json.extras,'this.import':{format:GLB_IMPORT_FORMAT,unit,up}}};
  return {bytes:write(out,binary),report:{...report,changed:true,roots:roots.length,matrix}};
}
