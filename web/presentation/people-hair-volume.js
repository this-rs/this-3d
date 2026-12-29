import {Data3DTexture,LinearFilter} from 'three';

// Rebuild a coarse optical volume after grooming. Each guide deposits
// length, not knots: sparse long guides must not disappear next to a
// densely sampled curl. The padding leaves room for centred differences.
export function hairVolume(points,count,span){
  const n=64,plane=n*n,size=plane*n,scale=60/65535;
  const density=new Float32Array(size),scratch=new Float32Array(size);
  const bytes=new Uint8Array(4*size);
  for(let root=0;root<count*80;root+=80){
    let x=points[root]*scale+2,y=points[root+1]*scale+2,z=points[root+2]*scale+2;
    for(let i=root+4;i<root+80;i+=4){
      const dx=points[i]*scale+2-x,dy=points[i+1]*scale+2-y,dz=points[i+2]*scale+2-z;
      const length=Math.sqrt(dx*dx+dy*dy+dz*dz);
      const samples=Math.max(1,Math.ceil(length*1.5));
      for(let j=0;j<samples;j++){
        const t=(j+.5)/samples;
        density[Math.floor(x+t*dx)+n*Math.floor(y+t*dy)+plane*Math.floor(z+t*dz)]+=length/samples;
      }
      x+=dx;y+=dy;z+=dz;
    }
  }
  function blur(src,dst,s){
    for(let i=s;i<size-s;i++)dst[i]=.25*(src[i-s]+2*src[i]+src[i+s]);
  }
  blur(density,scratch,1);
  blur(scratch,density,n);
  blur(density,scratch,plane);
  // The gradient points out of each lock, including the sides facing
  // a part. Its confidence fades in air and deep inside a uniform mass.
  const unit=Math.max(.1,(span/.522)**2*count/18000);
  for(let i=plane;i<size-plane;i++){
    const dx=scratch[i-1]-scratch[i+1],dy=scratch[i-n]-scratch[i+n];
    const dz=scratch[i-plane]-scratch[i+plane];
    const length=Math.sqrt(dx*dx+dy*dy+dz*dz);
    const gain=127/(length+8*unit+.25*scratch[i]);
    bytes[i*4]=128+gain*dx;
    bytes[i*4+1]=128+gain*dy;
    bytes[i*4+2]=128+gain*dz;
    bytes[i*4+3]=255/(1+scratch[i]/(46*unit));
  }
  const texture=new Data3DTexture(bytes,n,n,n);
  texture.minFilter=texture.magFilter=LinearFilter;
  texture.needsUpdate=true;
  return texture;
}
