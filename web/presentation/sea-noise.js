// Periodic textures keep the high-frequency detail out of the wave solver.
import * as THREE from 'three';

export function noise(size,dimensions,bands,seed){
  const values=new Float32Array(size**dimensions);
  let weight=1;
  for(const n of bands){
    const grid=Float32Array.from({length:n**dimensions},()=>{
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296-.5;
    });
    const axes=Array.from({length:size},(_,i)=>{
      const s=i*n/size,a=Math.floor(s),t=s-a;
      return [a,(a+1)%n,t*t*(3-2*t)];
    });
    const lerp=(a,b,t)=>a+(b-a)*t;
    let k=0;
    for(let z=0;z<(dimensions===2?1:size);z++){
      const [iz,jz,w]=axes[z];
      for(const [iy,jy,v] of axes){
        const a=n*(iy+n*iz),b=n*(jy+n*iz),c=n*(iy+n*jz),d=n*(jy+n*jz);
        for(const [x,y,t] of axes){
          const lo=lerp(lerp(grid[a+x],grid[a+y],t),lerp(grid[b+x],grid[b+y],t),v);
          const hi=dimensions===2?lo:lerp(lerp(grid[c+x],grid[c+y],t),lerp(grid[d+x],grid[d+y],t),v);
          values[k++]+=lerp(lo,hi,w)*weight;
        }
      }
    }
    weight*=.53;
  }
  return values;
}

export function cloudVolume(){
  const n=80;
  const values=noise(n,3,[5,10,20,40],3291);
  const bytes=new Uint8ClampedArray(values.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=128+values[i]*222;
  const field=new THREE.Data3DTexture(new Uint8Array(bytes.buffer),n,n,n);
  field.format=THREE.RedFormat;
  field.wrapS=field.wrapT=field.wrapR=THREE.RepeatWrapping;
  field.minFilter=field.magFilter=THREE.LinearFilter;
  field.needsUpdate=true;
  return field;
}

export function rippleMap(){
  const n=256, mask=n-1;
  const h=noise(n,2,[9,18,36,72,126],997);
  const cells=noise(n,2,[23,46,92],30481);
  const bytes=new Uint8ClampedArray(n*n*4);
  for(let z=0;z<n;z++)for(let x=0;x<n;x++){
    const i=x+n*z;
    bytes[4*i]=128+525*(h[((x+1)&mask)+n*z]-h[((x-1)&mask)+n*z]);
    bytes[4*i+1]=128+525*(h[x+n*((z+1)&mask)]-h[x+n*((z-1)&mask)]);
    bytes[4*i+2]=128+216*h[i];
    bytes[4*i+3]=128+216*cells[i];
  }
  const map=new THREE.DataTexture(new Uint8Array(bytes.buffer),n,n);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.generateMipmaps=true;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}
