// Periodic textures keep the high-frequency detail out of the wave solver.
import * as THREE from 'three';

// A horizontal lattice row feeds many consecutive pixel rows. Retain
// the two interpolants in Float64 so the vertical mix and accumulation
// round in exactly the same order as the general 3D sampler.
function plane(size,bands,seed){
  const values=new Float32Array(size*size);
  const base=new Uint32Array(size),weight=new Float64Array(size);
  let lo=new Float64Array(size),hi=new Float64Array(size),gain=1;
  for(const n of bands){
    const grid=new Float32Array(n*n);
    for(let i=0;i<grid.length;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      grid[i]=seed/4294967296-.5;
    }
    for(let x=0;x<size;x++){
      const s=x*n/size,i=Math.floor(s),t=s-i;
      base[x]=i;
      weight[x]=t*t*(3-2*t);
    }
    function row(j,out){
      for(let x=0;x<size;x++){
        const a=base[x],p=grid[j+a],q=grid[j+(a+1===n?0:a+1)];
        out[x]=p+(q-p)*weight[x];
      }
    }
    let previous=-2,k=0;
    for(let y=0;y<size;y++){
      const i=base[y];
      if(i!==previous){
        if(i===previous+1){const temp=lo;lo=hi;hi=temp;}
        else row(i*n,lo);
        row((i+1===n?0:i+1)*n,hi);
        previous=i;
      }
      const v=weight[y];
      for(let x=0;x<size;x++)values[k++]+=(lo[x]+(hi[x]-lo[x])*v)*gain;
    }
    gain*=.53;
  }
  return values;
}

// Flatten the axis tables for cloud volumes. Preserve the sequence
// of lerps and round only after accumulating a full band per voxel.
function volume(size,bands,seed){
  const count=size**3,values=new Float32Array(count);
  const a=new Uint32Array(size),b=new Uint32Array(size),weight=new Float64Array(size);
  let amplitude=1;
  for(const n of bands){
    const grid=new Float32Array(n**3);
    for(let i=0;i<grid.length;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      grid[i]=seed/4294967296-.5;
    }
    for(let i=0;i<size;i++){
      const s=i*n/size,u=Math.floor(s);
      a[i]=u;b[i]=(u+1)%n;const t=s-u;weight[i]=t*t*(3-2*t);
    }
    let index=0;
    for(let z=0;z<size;z++)for(let y=0;y<size;y++){
      const p=n*(a[y]+n*a[z]),q=n*(b[y]+n*a[z]),r=n*(a[y]+n*b[z]),s=n*(b[y]+n*b[z]);
      const v=weight[y],w=weight[z];
      for(let x=0;x<size;x++){
        const i=a[x],j=b[x],u=weight[x];
        const e=grid[p+i]+(grid[p+j]-grid[p+i])*u,f=grid[q+i]+(grid[q+j]-grid[q+i])*u;
        const g=grid[r+i]+(grid[r+j]-grid[r+i])*u,h=grid[s+i]+(grid[s+j]-grid[s+i])*u;
        const lo=e+(f-e)*v,hi=g+(h-g)*v;
        values[index++]+=(lo+(hi-lo)*w)*amplitude;
      }
    }
    amplitude*=.53;
  }
  return values;
}

export function noise(size,dimensions,bands,seed){
  if(dimensions===2)return plane(size,bands,seed);
  return volume(size,bands,seed);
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
