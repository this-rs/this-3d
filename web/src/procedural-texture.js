import {Color,DataTexture,LinearFilter,LinearMipmapLinearFilter,NearestFilter,NoColorSpace,RepeatWrapping,SRGBColorSpace} from 'three';
import {toColor} from './scene-color.js';

// Local procedural textures for SceneV2 (solid, checker, gradient, noise, voronoi,
// bricks, stripes, dots, wood, marble). Every type is a scalar field f in [0,1]
// on a 128x128 tile, mixed between colorA (f=0) and colorB (f=1). The same
// field serves three usages: 'color' (sRGB), 'data' (raw channels for roughness
// G / metallic B) and 'normal' (tangent-space normals derived from f).
export const TEXTURE_SIZE=128;
const TAU=Math.PI*2;
const clamp01=v=>v<0?0:v>1?1:v;

// lowbias32 integer hash, deterministic across engines.
function hash(a,b,c){
  let h=(Math.imul(a|0,0x9e3779b1)^Math.imul(b|0,0x85ebca6b)^Math.imul(c|0,0xc2b2ae35))>>>0;
  h^=h>>>16;h=Math.imul(h,0x7feb352d)>>>0;h^=h>>>15;h=Math.imul(h,0x846ca68b)>>>0;h^=h>>>16;
  return h>>>0;
}
const unit=(a,b,c)=>hash(a,b,c)/4294967296;
const wrap=(i,p)=>((i%p)+p)%p;
const smooth=t=>t*t*(3-2*t);

// Periodic value noise: `cells` lattice cells per tile, so the tile repeats seamlessly.
function valueNoise(u,v,cells,seed){
  const x=u*cells,y=v*cells,ix=Math.floor(x),iy=Math.floor(y),fx=smooth(x-ix),fy=smooth(y-iy);
  const at=(i,j)=>unit(wrap(i,cells),wrap(j,cells),seed);
  const top=at(ix,iy)*(1-fx)+at(ix+1,iy)*fx, bottom=at(ix,iy+1)*(1-fx)+at(ix+1,iy+1)*fx;
  return top*(1-fy)+bottom*fy;
}
function fbm(u,v,cells,octaves,seed){
  let sum=0,amplitude=.5,total=0;
  for(let o=0;o<octaves;o++){
    sum+=amplitude*valueNoise(u,v,cells<<o,seed+o);
    total+=amplitude;amplitude/=2;
  }
  return sum/total;
}
function voronoi(u,v,cells,jitter,seed){
  const x=u*cells,y=v*cells,ix=Math.floor(x),iy=Math.floor(y);
  let best=Infinity;
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
    const cx=ix+i,cy=iy+j,px=wrap(cx,cells),py=wrap(cy,cells);
    const dx=cx+.5+(unit(px,py,seed)-.5)*jitter-x, dy=cy+.5+(unit(px,py,seed+7919)-.5)*jitter-y;
    best=Math.min(best,dx*dx+dy*dy);
  }
  return clamp01(Math.sqrt(best)*1.2);
}

/** Apply defaults documented in docs/scene-materials.md. */
export function proceduralParams(spec){
  return {
    type:spec.type,scale:spec.scale??8,seed:spec.seed??1,octaves:spec.octaves??4,jitter:spec.jitter??
      (spec.type==='dots'?.4:1),mortar:spec.mortar??.08,radius:spec.radius??.3,angle:spec.angle??0,
    turbulence:spec.turbulence??(spec.type==='marble'?3:1.5),
  };
}

/** Scalar field f(u,v) in [0,1] for a tile coordinate in [0,1). */
export function proceduralField(spec){
  const p=proceduralParams(spec),s=p.scale,n=TEXTURE_SIZE;
  switch(p.type){
    case 'solid': return ()=>0;
    // Pixel-exact legacy forms: checker and gradient index texels, not unit coordinates.
    case 'checker': return (u,v)=>(Math.floor(u*s)+Math.floor(v*s))%2;
    case 'gradient': return u=>u*n/(n-1);
    case 'noise': return (u,v)=>fbm(u,v,s,p.octaves,p.seed);
    case 'voronoi': return (u,v)=>voronoi(u,v,s,p.jitter,p.seed);
    case 'bricks': {
      const rows=s,cols=Math.max(1,s>>1);
      return (u,v)=>{
        const row=Math.floor(v*rows),x=u*cols+(row&1?.5:0),fx=x-Math.floor(x),fy=v*rows-row;
        // Distance to the nearest brick edge in tile units; mortar is a fraction of the brick height.
        const edge=Math.min(Math.min(fx,1-fx)/cols,Math.min(fy,1-fy)/rows);
        return edge<p.mortar/rows/2?1:0;
      };
    }
    case 'stripes': {
      const c=Math.cos(p.angle*Math.PI/180),d=Math.sin(p.angle*Math.PI/180);
      return (u,v)=>{const t=(u*c+v*d)*s;return t-Math.floor(t)<.5?0:1};
    }
    case 'dots': return (u,v)=>{
      const x=u*s,y=v*s,ix=Math.floor(x),iy=Math.floor(y),px=wrap(ix,s),py=wrap(iy,s);
      const cx=.5+(unit(px,py,p.seed)-.5)*p.jitter*(1-2*p.radius), cy=.5+(unit(px,py,p.seed+7919)-.5)*p.jitter*(1-2*p.radius);
      return Math.hypot(x-ix-cx,y-iy-cy)<p.radius?1:0;
    };
    case 'wood': return (u,v)=>{
      const ring=u*s*.5+p.turbulence*fbm(u,v,Math.max(1,s>>1),p.octaves,p.seed);
      const t=ring-Math.floor(ring);
      return 1-Math.abs(2*t-1);
    };
    case 'marble': return (u,v)=>{
      const k=Math.max(1,s>>2);
      return .5+.5*Math.sin(TAU*(k*(u+v)+p.turbulence*fbm(u,v,Math.max(1,s>>1),p.octaves,p.seed)));
    };
    default: throw new TypeError('Unsupported procedural type');
  }
}


/** RGBA8 bytes for one usage ('color' | 'data' | 'normal'). Alpha is 0 where f>=.5 when spec.cutout. */
export function proceduralPixels(spec,usage='color'){
  const n=TEXTURE_SIZE,field=proceduralField(spec),bytes=new Uint8Array(n*n*4);
  const f=new Float32Array(n*n);
  // Legacy checker/gradient evaluated at texel corners (x*scale/n); keep that sampling.
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)f[y*n+x]=field(x/n,y/n);
  if(usage==='normal'){
    const h=(x,y)=>f[wrap(y,n)*n+wrap(x,n)],strength=3;
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const dx=(h(x+1,y)-h(x-1,y))*strength,dy=(h(x,y+1)-h(x,y-1))*strength,len=Math.hypot(dx,dy,1);
      bytes.set([Math.round((-dx/len*.5+.5)*255),Math.round((-dy/len*.5+.5)*255),Math.round((1/len*.5+.5)*255),255],4*(y*n+x));
    }
    return bytes;
  }
  const a=toColor(spec.colorA??spec.color), b=toColor(spec.colorB??'262f42'), color=new Color();
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const value=f[y*n+x];
    color.copy(a).lerp(b,value).convertLinearToSRGB();
    bytes.set([Math.round(color.r*255),Math.round(color.g*255),Math.round(color.b*255),spec.cutout&&value>=.5?0:255],4*(y*n+x));
  }
  return bytes;
}

/** A repeating DataTexture. Colour textures are sRGB; data and normal textures are linear. */
export function proceduralTexture(spec,high,usage='color'){
  const t=new DataTexture(proceduralPixels(spec,usage),TEXTURE_SIZE,TEXTURE_SIZE);
  t.colorSpace=usage==='color'?SRGBColorSpace:NoColorSpace;
  t.wrapS=t.wrapT=RepeatWrapping;
  t.generateMipmaps=high;
  t.minFilter=high?LinearMipmapLinearFilter:NearestFilter;
  t.magFilter=high?LinearFilter:NearestFilter;
  if(high)t.anisotropy=4;
  t.needsUpdate=true;
  return t;
}
