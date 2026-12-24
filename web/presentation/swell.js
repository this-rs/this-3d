// Deterministic parametric Gerstner surface. Keep generation and sampling in
// the arithmetic order of src/swell.rs, including its no_std square root.
import {sine,cosine} from '../src/portable-math.js';

const TAU=2*Math.PI;
function root(x){
  let g=Math.max(1,x);
  for(;;){
    const next=.5*(g+x/g);
    if(next>=g)return g;
    g=next;
  }
}

// tanh(kh) from Lambert's continued fraction on [0,1/4], then double
// the argument. Beyond 20 it rounds to 1 in binary64.
function depthFactor(x){
  if(x>=20)return 1;
  let halves=0;
  while(x>.25){x*=.5;halves++;}
  let denominator=13;
  for(let n=11;n>=1;n-=2)denominator=n+x*x/denominator;
  let v=x/denominator;
  for(let i=0;i<halves;i++)v=2*v/(1+v*v);
  return v;
}

function sampleSurface(waves,horizontal,x,z,time){
  if(![x,z,time].every(v=>Number.isFinite(v)&&Math.abs(v)<=1e7))throw new RangeError('InvalidSample');
  let px=x, py=0, pz=z, vx=0, vy=0, vz=0;
  // Tangents to the surface are (xx,yx,xz) and (xz,yz,zz).
  let xx=1, xz=0, zz=1, yx=0, yz=0;
  for(let i=0;i<waves.length;i++){
    const {kx,kz,amplitude,omega,phase}=waves[i];
    let angle=kx*x+kz*z-omega*time+phase;
    // Reduce large phases in two exact products before portable-math's
    // quarter-turn reduction so long sessions do not lose low bits.
    if(Math.abs(angle)>1e5){
      const turns=Math.trunc(angle/TAU), lo=turns%8192, hiTau=6.2831853069365025;
      angle=angle-(turns-lo)*hiTau-lo*hiTau-turns*2.430840202602477e-10;
    }
    const a=amplitude*sine(angle), b=amplitude*cosine(angle);
    const q=horizontal[i];
    px+=q*kx*b;
    py+=a;
    pz+=q*kz*b;
    vx+=q*kx*a*omega;
    vy-=b*omega;
    vz+=q*kz*a*omega;
    xx-=q*kx*kx*a;
    xz-=q*kx*kz*a;
    zz-=q*kz*kz*a;
    yx+=kx*b;
    yz+=kz*b;
  }
  // Cross product dz × dx. Its y component is horizontal area change.
  const nx=yz*xz-zz*yx, ny=zz*xx-xz*xz, nz=xz*yx-xx*yz;
  const length=root(nx*nx+ny*ny+nz*nz);
  return {position:[px,py,pz],normal:[nx/length,ny/length,nz/length],
    velocity:[vx,vy,vz],jacobian:ny};
}

/** Wind controls an illustrative directional spectrum, not a weather forecast.
 * Direction is measured from +Z towards +X. The sample arguments are
 * undisplaced particle labels in metres and absolute time in seconds.
 */
export function createSwell(options={}){
  if(!options||typeof options!=='object'||Array.isArray(options)||
      Object.keys(options).some(k=>!['wind','direction','depth','seed'].includes(k)))
    throw new TypeError('Invalid swell fields');
  const {wind=10,direction=.42,depth=80,seed=1}=options;
  if(!Number.isFinite(wind)||wind<0||wind>30)throw new RangeError('InvalidWind');
  if(!Number.isFinite(direction))throw new RangeError('InvalidDirection');
  if(!Number.isFinite(depth)||depth<.1||depth>11000)throw new RangeError('InvalidDepth');
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError('InvalidSeed');
  let state=seed;
  const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);

  // Logarithmic wavelength bands. Short waves spread more widely and a
  // second train crosses the prevailing wind. Sample every band at all winds.
  const waves=[];
  let band=31, height=0, slope=0;
  const u=wind/10, strength=u*u/(.55+.45*u);
  for(let i=0;i<24;i++){
    const length=band*(.93+.14*random());
    const k=TAU/length;
    const angle=direction%TAU+(.35+.029*i)*(2*random()-1)-(i%5===3?.89:0);
    const amplitude=strength*length*(.0045+.0058*random());
    const omega=root(9.81*k*depthFactor(k*depth));
    waves.push({kx:k*sine(angle),kz:k*cosine(angle),amplitude,omega,phase:TAU*random()});
    height+=amplitude;
    slope+=amplitude*k;
    band*=.844;
  }
  // Never reach the bottom, even if all troughs align. Limit the sum of
  // horizontal derivative norms to keep the surface from folding over.
  const scale=height>.42*depth ? .42*depth/height : 1;
  const limit=.959*wind/(wind+1);
  const steepness=slope*scale>limit?limit/(slope*scale):1;
  const horizontal=new Float64Array(waves.length);
  for(const [i,wave] of waves.entries()){
    wave.amplitude*=scale;
    wave.steepness=steepness;
    horizontal[i]=steepness/root(wave.kx*wave.kx+wave.kz*wave.kz);
    Object.freeze(wave);
  }
  Object.freeze(waves);
  return Object.freeze({waves,sample:(x,z,time)=>sampleSurface(waves,horizontal,x,z,time)});
}
