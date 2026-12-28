import {radius as R,noise} from './site.js';
import {globalHeight} from './world.js';
import {smooth} from '../../presentation/planet-rings.js';

const home=[1,0,0,0,1,0,0,0,1];
const tau=2*Math.PI;
function hash(i,j,seed){
  // Mix before combining the axes. XOR of signed products otherwise
  // gives reflected cells on the two sides of an axis the same stream.
  let x=Math.imul(i^seed,1597334677);
  x=Math.imul((x^(x>>>16))+j,3812015801);
  x=Math.imul(x^(x>>>16),2246822507);
  x=Math.imul(x^(x>>>13),3266489909);
  return x^(x>>>16);
}

export function randomStream(seed){
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
}

// The two half-open discs meet at the equator of the original lake's
// stereographic chart. Coordinates, seed and altitude of a sample belong
// to the disc. Only the last projection depends on the viewer.
export function chartHeight(u,v,sign=1){
  const d=(u*u+v*v)/(4*R*R),k=1/(1+d);
  return globalHeight(k*u/R,sign*(1-d)*k,k*v/R);
}

export function createPlacement(origin){
  const [ex,ey,ez,nx,ny,nz,sx,sy,sz]=origin?.basis??home;
  function project(u,v,sign=1){
    // A chip may have crossed the seam from its parent boulder. Use
    // the receiving disc's tangent just like a tree rooted there.
    let d=(u*u+v*v)/(4*R*R);
    if(d>1){u/=d;v/=d;d=1/d;sign=-sign;}
    const k=1/(1+d);
    const X=k*u/R,Y=sign*(1-d)*k,Z=k*v/R;
    const r=2*R/(1+X*nx+Y*ny+Z*nz);
    const local=sign===1&&(!origin||origin.home);
    const x=local?u:r*(X*ex+Y*ey+Z*ez);
    const z=local?v:r*(X*sx+Y*sy+Z*sz);
    // Rotate chart +u into local east/south. Transport the same tangent
    // through the viewer's stereographic projection, including at a pole.
    const a=1-X*u/(2*R),b=-sign*X,c=-Z*u/(2*R);
    const q=(a*nx+b*ny+c*nz)/(2*R);
    const turn=Math.atan2(a*sx+b*sy+c*sz-q*z,a*ex+b*ey+c*ez-q*x);
    return {x,z,turn,u,v,sign,X,Y,Z,k};
  }

  // Bounds include the full nonlinear magnification over the search disc.
  // Local density is corrected for the squared stereographic scale. A
  // skipped cell never advances the stream of a neighbouring cell.
  function visit(step,reach,salt,accept){
    for(const sign of [1,-1]){
      if(sign*ny< -reach/R)continue;
      const scale=2*R/(1+sign*ny);
      const cx=nx*scale,cz=nz*scale,bound=reach*scale/R*(1+2*reach/R);
      for(let j=Math.floor((cz-bound)/step);j<=Math.floor((cz+bound)/step);j++){
        for(let i=Math.floor((cx-bound)/step);i<=Math.floor((cx+bound)/step);i++){
          const seed=hash(i,j,sign>0?salt:salt^0x79a0ec85),rand=randomStream(seed);
          const u=step*(i+.135+.73*rand()),v=step*(j+.135+.73*rand());
          if((u-cx)**2+(v-cz)**2>bound*bound)continue;
          const d=(u*u+v*v)/(4*R*R);
          if(sign===1?d>1:d>=1)continue;
          if(rand()*(1+d)**2>=1)continue;
          const point=project(u,v,sign);
          if(point.x**2+point.z**2<=reach*reach)accept(point,rand,seed);
        }
      }
    }
  }
  // Distant records stay eight floats wide. Recover the tangent only
  // when a billboard is promoted to the detailed model by the walker.
  function rotation(x,z){
    const d=(x*x+z*z)/(4*R*R),k=1/(1+d),h=R*(1-d);
    const X=k*(x*ex+h*nx+z*sx),Y=k*(x*ey+h*ny+z*sy),Z=k*(x*ez+h*nz+z*sz);
    const scale=2*R/(R+Math.abs(Y));
    return project(scale*X,scale*Z,Y<0?-1:1).turn;
  }
  return {project,visit,rotation,atLake:ny>0&&R*Math.hypot(nx,nz)<78};
}

// The same climate samples and clearance limits apply on both sides of
// the detailed/distant handover. Never use a height interpolated from
// viewer-dependent terrain triangles to choose a species or its size.
export function climate(point){
  const {X,Y,Z}=point;
  const a=R*(X+.41*Y),b=R*(Z-.37*Y),c=R*(Y-.41*X+.37*Z);
  const wet=Math.min(1,Math.max(0,.5+.13*noise(a/7800,b/7800)+.29*noise(a/125,b/125)
    +.23*noise((b-.39*a+.6*c)/31,(a+.39*b-.85*c)/31)));
  const thaw=1-smooth(((.32*X+.33*Y-Z)/Math.hypot(.32,.33,1)-.63)/.26);
  const y=globalHeight(X,Y,Z);
  const trees=thaw*(1-smooth((y+213*(.5-wet)-260)/410))*(.16+.84*smooth((wet-.19)/.49));
  const grass=thaw*(1-smooth((y-510)/570));
  return {y,wet,trees,grass};
}

export function grade({u,v,sign,k},altitude,span=1){
  const step=span/k;
  const dx=(chartHeight(u+step,v,sign)-altitude)/span;
  const dz=(chartHeight(u,v+step,sign)-altitude)/span;
  return {slope:Math.hypot(dx,dz),down:Math.atan2(-dz,-dx)};
}

// Reserve a footprint per cell before generating branches or shingle.
// Even a rock at the exact landing point stays where the terrain put it.
export function groveSites(map){
  const pines=[],aspen=[],stones=[];
  map.visit(4,34,297431,(point,rand,seed)=>{
    const {x,z,u,v,sign,k}=point;
    if(sign>0&&u*u+v*v<31*31)return;
    const kind=rand(),distance=Math.hypot(x,z);
    if(kind<.49&&distance>23)return;
    const {y,wet,trees,grass}=climate(point);
    if(kind<.49){
      const spruce=kind<.11,big=kind<.21;
      const growth=big?trees:grass*(.42+.64*wet);
      if(y<.55||rand()>=growth||grade(point,y).slope>1.05)return;
      const h=(big?4.7+6*rand():.37+1.49*rand())*(.68+.32*growth);
      if(spruce)pines.push({...point,seed,h,near:rand()<.4});
      else aspen.push({...point,seed,h});
      return;
    }
    const {slope,down}=grade(point,y),shore=Math.abs(y)<1.22;
    const scatter=shore?1:Math.min(1,.41+.47*(1-grass*wet)+.73*slope);
    if(rand()>scatter)return;
    const angle=(slope<.055?tau*rand():down)+(shore?Math.PI/2:0)+.59*(rand()-.5);
    const c=Math.cos(angle),s=Math.sin(angle);
    const r=.043+(shore?.46:.54+.74*scatter)*rand()**5;
    if(distance<=26)stones.push({...point,seed,r,altitude:y});
    const count=7+Math.floor(rand()*14);
    for(let j=0;j<count;j++){
      const a=(rand()-(shore?.5:.14))*(.55+5*r),b=(rand()-.5)*(.31+1.91*r);
      const size=(.024+.22*r)*(.35+rand()**2);
      const p=map.project(u+(c*a-s*b)/k,v+(s*a+c*b)/k,sign);
      if(p.x*p.x+p.z*p.z<=26*26)stones.push({...p,seed:hash(seed,j,3127),r:size,chip:size<=.093});
    }
  });
  return {pines,aspen,stones};
}
