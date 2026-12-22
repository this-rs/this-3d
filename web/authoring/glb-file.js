// The container of a binary glTF 2 file: a header, one JSON chunk, at most one
// binary chunk. Its sizes are checked against each other and against bounds
// before anything is decoded. Internal to the offline steps, which say in
// `fail` whose refusal it is.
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
