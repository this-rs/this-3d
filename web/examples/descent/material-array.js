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

// Only millimetre-scale crystals belong in the repeating snow layer.
// Derive height and slopes on a torus, so even the wrap has no ridge.
// Broader drifts come from the wind field and impressions from contacts.
export function snowTexels(){
  const n=1024,mask=n-1;
  const noise=new Uint8Array(n*n),bytes=new Uint8ClampedArray(4*n*n);
  let seed=0x5c71ae39;
  for(let i=0;i<noise.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    noise[i]=seed>>>24;
  }
  // Soften the height before taking differences. One texel represents
  // about 2 mm. Keep all four channels centred for mip filtering.
  for(let y=0;y<n;y++){
    const row=y*n,above=((y+1)&mask)*n,below=((y-1)&mask)*n;
    for(let x=0;x<n;x++){
      const i=row+x;
      const sum=4*noise[i]+noise[row+((x+1)&mask)]+noise[row+((x-1)&mask)]
        +noise[above+x]+noise[below+x];
      bytes[4*i+2]=128+(sum-1020)/64;
    }
  }
  for(let y=0;y<n;y++){
    const row=y*n,above=((y+1)&mask)*n,below=((y-1)&mask)*n;
    for(let x=0;x<n;x++){
      const i=4*(row+x);
      const dx=bytes[4*(row+((x-1)&mask))+2]-bytes[4*(row+((x+1)&mask))+2];
      const dy=bytes[4*(below+x)+2]-bytes[4*(above+x)+2];
      bytes[i]=128+2*dx;
      bytes[i+1]=128+2*dy;
      bytes[i+3]=128+(Math.abs(dx)+Math.abs(dy)-11)/2;
    }
  }
  return bytes;
}

// One sampler for three independent charts, each with its own mip chain.
// `floor`: what has come down from the trees, in the chart of `canopy`.
export function groundLayers(trail,powder,canopy,aerial,floor){
  const {width,height,data}=trail.image;
  if(width!==canopy.image.width||height!==canopy.image.height||
     data.length!==powder.length||data.length!==4*width*height||
     (floor&&floor.length!==2*width*height)||(aerial&&aerial.length!==2*width*height))throw Error('Incompatible ground maps');
  const bytes=new Uint8Array(4*data.length);
  bytes.set(data);
  bytes.set(powder,data.length);
  const c=canopy.image.data;
  for(let i=0,j=2*data.length;i<c.length;i+=2,j+=4){
    bytes[j]=c[i];bytes[j+1]=c[i+1];
    if(aerial){bytes[j+2]=aerial[i];bytes[j+3]=aerial[i+1];}
    if(floor){bytes[j+data.length]=floor[i];bytes[j+data.length+1]=floor[i+1];}
  }
  return layers(bytes,width,height,1,4);
}

// The soil scans and procedural grains all use the same repeat, mip
// and anisotropy settings. Keep the two invariant scans across travel.
export function mineralTexels({earth,gravel}){
  const {read,close}=scanReader();
  const result={colour:read(earth),normal:read(gravel),anisotropy:earth.anisotropy};
  close();
  return result;
}

// `floors`: the leaves and the needles that crates/flora has let fall.
export function mineralLayers(grains,{colour,normal,anisotropy},floors=[]){
  const {width,height,data}=grains.image;
  if(data.length!==4*width*height||data.length!==colour.length||normal.length!==colour.length||floors.some(f=>f.data.length!==data.length))
    throw Error('Incompatible mineral maps');
  const bytes=new Uint8Array((3+floors.length)*data.length);
  bytes.set(data);
  bytes.set(colour,data.length);
  bytes.set(normal,2*data.length);
  floors.forEach((floor,i)=>bytes.set(floor.data,(3+i)*data.length));
  return layers(bytes,width,height,anisotropy,3+floors.length);
}

function layers(bytes,width,height,anisotropy,count){
  const texture=new DataArrayTexture(bytes,width,height,count);
  texture.anisotropy=anisotropy;
  texture.wrapS=texture.wrapT=RepeatWrapping;
  texture.magFilter=LinearFilter;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.generateMipmaps=true;
  texture.needsUpdate=true;
  return texture;
}
