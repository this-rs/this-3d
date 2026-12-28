import {DataTexture,RepeatWrapping,LinearMipmapLinearFilter,LinearFilter} from 'three';
import {rippleMap} from '../../presentation/sea-noise.js';

// The lowest ring covers the ten oblique directions with max(|kx|,|kz|)
// equal to three. They survive the last useful (8x8) mip without a
// Nyquist row or column. Higher bands share the same phases at every LOD.
const lowRing=[[3,1],[3,2],[3,3],[2,3],[1,3],[-1,3],[-2,3],[-3,3],[-3,2],[-3,1]];
const tau=2*Math.PI,modes=224;

function spectrum(region){
  let seed=12731^region;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const waves=[];
  for(let m=0;m<modes;m++){
    const angle=Math.PI*(m*.61803398875+.19*rand());
    const k=4.5*Math.pow(18,(m+rand())/modes);
    const [a,b]=lowRing[m]??[Math.round(k*Math.cos(angle)),Math.round(k*Math.sin(angle))];
    const gain=63/Math.sqrt(modes)/Math.hypot(a,b);
    waves.push({a,b,u:a*gain,v:b*gain,phase:tau*rand()});
  }
  return waves;
}

// Synthesize signed slopes from the same spatial frequencies at each
// resolution. A box average alone folds unresolved short waves back
// into slow, repeating lines, especially at the last few levels.
function windRows(waves,n){
  const x=new Float64Array(n),z=new Float64Array(n);
  const cos=new Float64Array(n/2),sin=new Float64Array(n/2);
  const reverse=new Uint16Array(n);
  for(let i=0;i<n/2;i++){
    cos[i]=Math.cos(tau*i/n);
    sin[i]=Math.sin(tau*i/n);
  }
  const byte=v=>Math.max(1,Math.min(255,128+Math.round(v)));
  return (pixels,size)=>{
    const mask=size-1;
    for(let i=0;i<size;i++)reverse[i]=(reverse[i>>1]>>1)|((i&1)*(size>>1));
    const band=[];
    for(const {a,b,u,v,phase} of waves){
      const f=Math.max(Math.abs(a),Math.abs(b))/size;
      if(f>=.5)continue;
      // Roll off over the last part of the passband. The half-texel
      // offset keeps the samples centred on the same physical chart.
      const t=Math.min(1,(.5-f)*5);
      const gain=.5*t*t*(3-2*t);
      band.push({pos:reverse[a&mask],neg:reverse[-a&mask],u:u*gain,v:v*gain,
        start:phase+Math.PI*(a+b)*(1/size-1/n),step:tau*b/size});
    }
    for(let j=0,i=0;j<size;j++){
      x.fill(0,0,size);z.fill(0,0,size);
      // Pack both real slopes into one complex inverse FFT per row.
      // (u+i v) cos(theta) contributes both signs of the frequency.
      for(const {pos,neg,u,v,start,step} of band){
        const arg=start+step*j,c=Math.cos(arg),s=Math.sin(arg);
        x[pos]+=u*c-v*s;
        z[pos]+=v*c+u*s;
        x[neg]+=u*c+v*s;
        z[neg]+=v*c-u*s;
      }
      for(let span=1;span<size;span*=2){
        const stride=n/(2*span);
        for(let base=0;base<size;base+=2*span)for(let k=0;k<span;k++){
          const a=base+k,b=a+span,c=cos[k*stride],s=sin[k*stride];
          const re=x[b]*c-z[b]*s,im=x[b]*s+z[b]*c;
          x[b]=x[a]-re;z[b]=z[a]-im;
          x[a]+=re;z[a]+=im;
        }
      }
      for(let k=0;k<size;k++,i+=4){
        pixels[i]=byte(x[k]);
        pixels[i+1]=byte(z[k]);
      }
    }
  };
}

// The two colour channels also drive the terrain. Replace only the
// slopes, leaving the seeded biome and material masks intact.
export function lakeWind(region=0){
  const map=rippleMap(),{width:n,data}=map.image;
  const slopes=windRows(spectrum(region),n);
  let pixels=data;
  for(let size=n;size>=1;size/=2){
    if(size<n){
      const prev=pixels;
      pixels=new Uint8Array(size*size*4);
      for(let j=0,i=0;j<size;j++)for(let col=0;col<size;col++,i++){
        const p=2*(j*2*size+col),q=p+2*size;
        for(let a=2;a<=3;a++){
          pixels[4*i+a]=Math.round(.25*(prev[4*p+a]+prev[4*p+4+a]+prev[4*q+a]+prev[4*q+4+a]));
        }
      }
    }
    slopes(pixels,size);
    map.mipmaps.push({data:pixels,width:size,height:size});
  }
  map.generateMipmaps=false;
  return map;
}

export function restoreWind(mipmaps){
  const {data,width,height}=mipmaps[0];
  const map=new DataTexture(data,width,height);
  map.wrapS=map.wrapT=RepeatWrapping;
  map.minFilter=LinearMipmapLinearFilter;
  map.magFilter=LinearFilter;
  map.mipmaps=mipmaps;
  map.generateMipmaps=false;
  map.needsUpdate=true;
  return map;
}
