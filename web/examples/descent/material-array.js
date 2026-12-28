import {DataArrayTexture,RepeatWrapping,LinearFilter,LinearMipmapLinearFilter} from 'three';

// DOM textures are uploaded with flipY. Array layers are raw bytes, so
// decode in the same orientation once, before assembling a landing site.
function scanReader(){
  const n=1024,canvas=document.createElement('canvas');
  canvas.height=canvas.width=n;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.translate(0,n);
  ctx.scale(1,-1);
  function read({image}){
    if(image.width!==n||image.height!==n)throw Error('Incorrect scan dimensions');
    ctx.drawImage(image,0,0);
    return ctx.getImageData(0,0,n,n).data;
  }
  return {read,close(){canvas.width=canvas.height=0;}};
}

// Pack two measured tangent components, relief and roughness. The JPEG
// normals have a small DC bias. Remove it once, before the GPU downsamples
// the signal, so every footprint tends towards a flat surface at distance.
export function snowTexels({snowNormal,snowHeight,snowRoughness}){
  const {read,close}=scanReader();
  const bytes=read(snowNormal);
  let u=0,v=0;
  for(let i=0;i<bytes.length;i+=4){u+=bytes[i];v+=bytes[i+1];}
  u=Math.round(4*u/bytes.length)-128;
  v=Math.round(4*v/bytes.length)-128;
  const height=read(snowHeight),roughness=read(snowRoughness);
  close();
  for(let i=0;i<bytes.length;i+=4){
    bytes[i]-=u;
    bytes[i+1]-=v;
    bytes[i+2]=height[i];
    bytes[i+3]=roughness[i];
  }
  return bytes;
}

// One sampler for three independent charts, each with its own mip chain.
export function groundLayers(trail,powder,canopy,aerial){
  const {width,height,data}=trail.image;
  if(width!==canopy.image.width||height!==canopy.image.height||
     data.length!==powder.length||data.length!==4*width*height||
     (aerial&&aerial.length!==2*width*height))throw Error('Incompatible ground maps');
  const bytes=new Uint8Array(3*data.length);
  bytes.set(data);
  bytes.set(powder,data.length);
  const c=canopy.image.data;
  for(let i=0,j=2*data.length;i<c.length;i+=2,j+=4){
    bytes[j]=c[i];bytes[j+1]=c[i+1];
    if(aerial){bytes[j+2]=aerial[i];bytes[j+3]=aerial[i+1];}
  }
  return layers(bytes,width,height,1);
}

// The soil scans and procedural grains all use the same repeat, mip
// and anisotropy settings. Keep the two invariant scans across travel.
export function mineralTexels({earth,gravel}){
  const {read,close}=scanReader();
  const result={colour:read(earth),normal:read(gravel),anisotropy:earth.anisotropy};
  close();
  return result;
}

export function mineralLayers(grains,{colour,normal,anisotropy}){
  const {width,height,data}=grains.image;
  if(data.length!==4*width*height||data.length!==colour.length||normal.length!==colour.length)
    throw Error('Incompatible mineral maps');
  const bytes=new Uint8Array(3*data.length);
  bytes.set(data);
  bytes.set(colour,data.length);
  bytes.set(normal,2*data.length);
  return layers(bytes,width,height,anisotropy);
}

function layers(bytes,width,height,anisotropy){
  const texture=new DataArrayTexture(bytes,width,height,3);
  texture.anisotropy=anisotropy;
  texture.wrapS=texture.wrapT=RepeatWrapping;
  texture.magFilter=LinearFilter;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.generateMipmaps=true;
  texture.needsUpdate=true;
  return texture;
}
