// Deterministic parametric Gerstner surface. Keep generation and sampling in
// the arithmetic order of src/swell.rs, including its no_std square root.
import {sine,cosine,exponential} from '../src/portable-math.js';
import {root,reduce} from './sea-math.js';
import {releaseSolver} from './sea-release.js';
export {createTrail,cruise} from './sea-trail.js';

/** Free gravity waves left by changes to the steady wake. */
export function createRelease(){return releaseSolver(wakeHeight);}

const TAU=2*Math.PI;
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

function validateSample(x,z,time){
  if(![x,z,time].every(v=>Number.isFinite(v)&&Math.abs(v)<=1e7))throw new RangeError('InvalidSample');
}

function sampleSurface(waves,horizontal,x,z,time){
  validateSample(x,z,time);
  let px=x, py=0, pz=z, vx=0, vy=0, vz=0;
  // Tangents to the surface are (xx,yx,xz) and (xz,yz,zz).
  let xx=1, xz=0, zz=1, yx=0, yz=0;
  for(let i=0;i<waves.length;i++){
    const {kx,kz,amplitude,omega,phase}=waves[i];
    const angle=reduce(kx*x+kz*z-omega*time+phase);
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

function ramp(lo,hi,value){
  const u=Math.min(1,Math.max(0,(value-lo)/(hi-lo)));
  return u*u*(3-2*u);
}

const bell=x=>exponential(-x*x);

/** Vertical displacement in metres for the studio's 5.6 m launch.
 * The offset from its centre is in metres, positive aft. Speed is in m/s.
 */
export function wakeHeight(crossTrack,aft,speed){
  validateSample(crossTrack,aft,speed);
  if(speed<0||speed>14)throw new RangeError('InvalidSample');
  if(speed===0||aft< -3||aft>90)return 0;
  const x=Math.abs(crossTrack),froude=speed/root(9.81*5.6);
  const spread=.3535534*Math.min(1,1.16/Math.max(.01,froude));
  const front=.16+Math.max(0,aft+2.6)*spread;
  if(x>front+6)return 0;

  // Pressure is local to the hull. The transom releases two inward
  // pulses which meet behind the motor, leaving a hollow at the stern.
  const flank=x-front,d=Math.max(0,aft),s=Math.max(0,aft-2.25);
  const bow=ramp(-2.75,-1.15,aft)*exponential(-.30*d);
  const width=.32+.04*d;
  let h=bow*(.32*bell(flank/width)-.175*bell((flank+.58)/(width*1.6)));
  const release=ramp(1.95,2.96,aft);
  const seam=.87-.26*s;
  h+=release*bell(s/4)*(.12*(bell((x-seam)/.39)+bell((x+seam)/.39))-.18*bell(x/.65)*bell(s/1.85));

  // Two divergent packets leave the bow and transom. For t = tan(theta),
  // stationary deep-water waves have k_parallel = g*sqrt(1+t²)/U².
  // Their group rays trail at slope t/(1+2t²). The dominant angles shift
  // with speed to keep the transverse wavelength near the hull beam.
  const speed2=speed*speed,k=9.81/Math.max(2.25,speed2);
  const packet=(a,b,t)=>{
    const centre=a*t/(1+2*t*t);
    const phase=k*root(1+t*t)*(a-b*t);
    return cosine(phase)*bell((b-centre)/(.74+.089*a));
  };
  const slope=Math.max(.88,.52*speed);
  const wedge=ramp(-.72,.45,-flank)*ramp(0,.84,x)*exponential(-.052*d);
  h+=wedge*(.161*ramp(0,3.8,d)*packet(d+2.6,x-.24,slope)+.093*release*packet(s,x-.86,1.37*slope));
  // Small-angle expansion of the transverse phase bends the crests.
  const phase=k*(aft-2.25-.5*x*x/(1+s));
  h+=.119*sine(phase)*bell(x/(1+.145*d))*release*exponential(-.091*s);
  return speed2/(12+speed2)*h;
}

// Lagrangian source and decay. Reconstruct the last four seconds from the
// spectrum instead of relying on the renderer's previous frame. Each row
// stores I minus the horizontal Jacobian and downward acceleration in g.
function sampleFoam(waves,horizontal,x,z,time){
  validateSample(x,z,time);
  const dt=.125,steps=32;
  const history=new Float64Array(4*(steps+1));
  for(let i=0;i<waves.length;i++){
    const {kx,kz,amplitude,omega,phase}=waves[i],q=horizontal[i];
    const angle=reduce(kx*x+kz*z-omega*time+phase);
    const c=cosine(omega*dt),s=sine(omega*dt);
    let a=amplitude*sine(angle),prior=a*c-amplitude*cosine(angle)*s;
    for(let j=0;j<history.length;j+=4){
      history[j]+=q*kx*kx*a;
      history[j+1]+=q*kx*kz*a;
      history[j+2]+=q*kz*kz*a;
      history[j+3]+=omega*omega/9.81*a;
      const next=2*c*a-prior;
      prior=a;a=next;
    }
  }
  let fresh=0,residual=0,source=0,area=0;
  for(let j=steps*4;j>=0;j-=4){
    const xx=history[j],xz=history[j+1],zz=history[j+2];
    const previous=area;
    area=(1-xx)*(1-zz)-xz*xz;
    if(j===steps*4)continue;
    const strain=.5*(xx+zz+root((xx-zz)*(xx-zz)+4*xz*xz));
    const convergence=Math.max(0,(previous-area)/(previous*dt));
    source=18*convergence*ramp(.135,.30,strain)*ramp(.22,.5,history[j+3])*Math.max(0,history[j+3]);
    // Transfer 25% of fresh foam to the wake each step, drain the wake,
    // then integrate production on the uncovered fraction implicitly.
    residual=(residual+.25*fresh)/1.16;
    fresh*=.75;
    fresh+=(1-fresh-residual)*(dt*source/(1+dt*source));
  }
  return {source,fresh,residual};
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
  return Object.freeze({waves,sample:(x,z,time)=>sampleSurface(waves,horizontal,x,z,time),
    foam:(x,z,time)=>sampleFoam(waves,horizontal,x,z,time)});
}
