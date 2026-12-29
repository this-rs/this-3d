// Match the native UV charts in stage::detail. The two data maps remain
// linear. All three are swapped on the same tick, including the nail donor.
const charts=['face','head','body'];
const slots=[['map'],['normalMap'],['aoMap','roughnessMap','metalnessMap']];
function jpegSide(bytes,side){
  if(bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return false;
  const word=i=>bytes[i]*256+bytes[i+1];
  for(let i=2;i+9<bytes.length&&bytes[i]===255;){
    const tag=bytes[i+1],length=word(i+2);
    if(length<2||i+2+length>bytes.length)return false;
    if(tag===192)return bytes[i+4]===8&&word(i+5)===side&&word(i+7)===side;
    i+=length+2;
  }
  return false;
}
export function readDetail(bytes,original){
  if(!(bytes instanceof Uint8Array)||bytes.length<12||bytes.length>24*1024**2||
    String.fromCharCode(...bytes.subarray(0,4))!=='NHD1')throw Error('Invalid People detail');
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(original){
    // Check at assembly, before the loader adds the thickness attribute.
    let stamp=2166136261;
    for(const b of original)stamp=Math.imul(stamp^b,16777619);
    if((stamp>>>0)!==data.getUint32(4,true))throw Error('Mismatched People detail');
  }
  let offset=12;
  const images=[];
  for(const name of charts)for(const keys of slots){
    const side=(name==='head'?1024:2048)/(keys.length>1?2:1);
    if(offset+4>bytes.length)throw Error('Truncated People detail');
    const size=data.getUint32(offset,true);
    offset+=4;
    const jpeg=bytes.subarray(offset,offset+size);
    if(jpeg.length!==size||!jpegSide(jpeg,side))throw Error('Invalid People detail image '+name+' '+keys[0]);
    images.push({name,keys,jpeg,side});
    offset+=size;
  }
  if(offset!==bytes.length)throw Error('Trailing People detail');
  return {images,seed:data.getUint32(8,true)};
}

export function attachDetail(actor,bytes,decode=globalThis.createImageBitmap?.bind(globalThis)){
  let pending;
  const dispose=actor.dispose;
  const detail={state:'idle',request:()=>pending??=load()};
  actor.dispose=()=>{
    detail.state='disposed';
    bytes=null;
    dispose.call(actor);
  };
  async function load(){
    if(detail.state==='disposed')return false;
    detail.state='loading';
    const bitmaps=new Set();
    try{
      const {images,seed}=readDetail(bytes);
      bytes=null;
      const materials=new Map();
      actor.group.traverse(({material:m})=>{
        if(charts.includes(m?.name))materials.set(m.name,m);
      });
      const changes=new Map();
      for(const {name,keys,jpeg,side} of images){
        if(detail.state==='disposed')return false;
        const material=materials.get(name);
        if(material?.userData.this?.skinProfile?.seed!==seed||!material[keys[0]]?.isTexture)
          throw Error('Incompatible People detail '+name);
        const bitmap=await decode(new Blob([jpeg],{type:'image/jpeg'}),
          {colorSpaceConversion:'none',premultiplyAlpha:'none',imageOrientation:'none'});
        bitmaps.add(bitmap);
        if(bitmap.width!==side||bitmap.height!==side)throw Error('Invalid People detail dimensions');
        for(const key of keys)if(material[key]?.isTexture)changes.set(material[key],bitmap);
      }
      if(detail.state==='disposed')return false;
      const old=new Set();
      for(const texture of changes.keys())old.add(texture.image);
      for(const [texture,bitmap] of changes){
        texture.image=bitmap;
        texture.anisotropy=4;
        texture.needsUpdate=true;
      }
      bitmaps.clear(); // The rig now owns the bitmaps and closes them on disposal.
      detail.state='ready';
      for(const bitmap of old)bitmap?.close?.();
      return true;
    }catch(error){
      if(detail.state==='disposed')return false;
      detail.state='failed';
      throw error;
    }finally{
      bytes=null;
      for(const bitmap of bitmaps)bitmap.close();
    }
  }
  actor.detail=detail;
  return detail;
}
