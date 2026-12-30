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
  const format=bytes instanceof Uint8Array?String.fromCharCode(...bytes.subarray(0,4)):'';
  if(!(bytes instanceof Uint8Array)||bytes.length<12||bytes.length>24*1024**2||
    (format!=='NHD1'&&format!=='NHD2'))throw Error('Invalid People detail');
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
  const groups=[];
  if(format==='NHD2'){
    const take=n=>{
      if(offset+n>bytes.length)throw Error('Truncated People hair detail');
      offset+=n;
      return offset-n;
    };
    const u32=()=>data.getUint32(take(4),true);
    const f32=()=>data.getFloat32(take(4),true);
    const sets=u32();
    if(sets>2)throw Error('Invalid People hair sets');
    for(let i=0;i<sets;i++){
      const noeuds=u32(),count=u32(),de=[f32(),f32(),f32()],grand=f32(),vaut=f32();
      if(![5,20].includes(noeuds)||groups.some(g=>g.noeuds===noeuds)||
        !count||count>(noeuds===5?24000:18000)||!de.every(Number.isFinite)||
        !(grand>0&&Number.isFinite(grand))||!(vaut>=1&&Number.isFinite(vaut)))
        throw Error('Invalid People hair detail');
      // Compressed images may end at an odd byte. Defer realignment
      // until the rig asks for these controls, keeping assembly zero-copy.
      const start=take(count*noeuds*8),end=take(count*4);
      groups.push({noeuds,de,grand,vaut,points:bytes.subarray(start,end),teintes:bytes.subarray(end,offset)});
    }
  }
  if(offset!==bytes.length)throw Error('Trailing People detail');
  return {images,seed:data.getUint32(8,true),groups};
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
