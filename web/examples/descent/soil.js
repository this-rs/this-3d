import {districtSite} from './district-site.js';
import * as THREE from 'three';
import {noise} from '../../presentation/sea-noise.js';
import {trailDistance} from './site.js';

export function tile(bytes,n) {
  const t=new THREE.DataTexture(new Uint8Array(bytes.buffer),n,n);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.generateMipmaps=true;
  t.magFilter=THREE.LinearFilter;
  t.minFilter=THREE.LinearMipmapLinearFilter;
  t.needsUpdate=true;
  return t;
}

// Four channels of independent, tileable information. The rocky substrate
// is lit once from the same azimuth as the scene. B stores short grass
// and dead stems between live tufts. A stores the relief for the normal.
export function substrate(region=0,n=1024) {
  // Smaller game atlases keep stone/fibre density and retire frequencies
  // that cannot be sampled. The full explorer retains all five bands.
  if(![256,512,1024].includes(n))throw new RangeError('Unsupported substrate size');
  const mask=n-1,area=(n/1024)**2;
  let seed=480169^region;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const relief=noise(n,2,[28,56,112,224,448].filter(b=>b<n/2),4665^region);
  const tint=new Float32Array(n*n);
  const mineral=new Float32Array(n*n);
  const stems=new Float32Array(n*n);
  const at=(x,z)=>(x&mask)+n*(z&mask);
  for(let i=0;i<relief.length;i++) {
    relief[i]+=.45*(rand()-.5);
    tint[i]=.8*(rand()-.5)+.57*relief[i];
    stems[i]=.64*(rand()-.5);
  }
  // Patchy gravel. Each clast has an elliptical footprint cut by two
  // fracture planes, a separate pigment and a partially buried rim.
  for(let group=0;group<2100*area;group++) {
    const x0=rand()*n,z0=rand()*n,spread=rand()*42+9;
    for(let stone=0;stone<17;stone++) {
      const x=x0+(rand()-.5)*spread,z=z0+(rand()-.5)*spread;
      const r=.57+1.35*rand()+8.5*rand()**12;
      const angle=rand()*Math.PI,c=Math.cos(angle),s=Math.sin(angle);
      const short=.43+.53*rand(),cut=.45+.45*rand();
      const grey=1.3*rand()-.74, height=.28+rand()*.28;
      for(let j=Math.floor(z-r);j<=z+r;j++)for(let i=Math.floor(x-r);i<=x+r;i++) {
        const a=((i-x)*c+(j-z)*s)/r,b=((j-z)*c-(i-x)*s)/(r*short);
        const t=Math.min(1-a*a-b*b,1.9*(cut-.6*a+.61*b),1.85*(.66+a+.12*b));
        if(t<=0)continue;
        const k=at(i,j);
        const top=height*r*Math.sqrt(t);
        if(top<relief[k])continue;
        relief[k]=top+.1*relief[k];
        tint[k]=grey+.23*tint[k];
        mineral[k]=Math.min(1,r*t*1.7);
      }
    }
  }
  for(let i=0;i<155000*area;i++) {
    const x=n*rand(),z=n*rand(),a=rand()*6.2832+.32*Math.sin(.012*x);
    const u=Math.cos(a),v=Math.sin(a),l=3+rand()*12,light=.8*rand()-.30;
    for(let j=0;j<l;j++){
      const k=at(Math.floor(x+j*u),Math.floor(z+j*v+.008*j*j));
      stems[k]=.26*stems[k]+light;
      if(i<5800*area) {
        relief[k]+=.24;
        tint[k]=light;
        mineral[k]=-.86;
      }
    }
  }
  const bytes=new Uint8ClampedArray(n*n*4);
  for(let z=0;z<n;z++)for(let x=0;x<n;x++) {
    const k=at(x,z),h=relief[k];
    const a=relief[at(x-1,z)],b=relief[at(x+1,z)];
    const c=relief[at(x,z-1)],d=relief[at(x,z+1)];
    const dx=.62*(a-b),dz=.62*(c-d);
    const sun=(.748*dx+.36-.567*dz)/Math.sqrt(1+dx*dx+dz*dz);
    const cavity=Math.max(0,.25*(a+b+c+d)-h);
    const shade=Math.max(0,relief[at(x+2,z-1)]-h-.79,relief[at(x+4,z-3)]-h-1.82);
    bytes[4*k]=110+89*tint[k]+83*sun-96*cavity-56*shade;
    bytes[4*k+1]=120+127*mineral[k];
    bytes[4*k+2]=128+183*stems[k]+74*tint[k];
    bytes[4*k+3]=126+125*h;
  }
  return tile(bytes,n);
}

// Metre-scale erosion and colour variation have a different period and
// orientation to the fine grain. Encode the trail in its own local chart.
// The trail weight reaches zero at the texture boundary in both axes.
export function trailMask(withTrail=true,region=0) {
  const n=1024;
  const bank=noise(n,2,[7,15,29,60,121,227],294281^region);
  const wear=noise(n,2,[19,36,73,137,313],6974^region);
  // The earth tint can be reconstructed from R and G in the shader.
  // Use A for smooth displacement of the procedural grains. The colour
  // scan has its own planet-fixed coordinates, independent of this tile.
  const drift=noise(n,2,[8,15,27],735497^region);
  const bytes=new Uint8ClampedArray(n*n*4);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++) {
    const k=i+n*j,x=((i+.5)/n-.5)*64,z=((j+.5)/n-.5)*64;
    const edge=(withTrail?trailDistance(x,z):5)+.27*bank[k]+.31*wear[k];
    const trail=1-THREE.MathUtils.smoothstep(edge,.42,1.19);
    const track=trail*(1-THREE.MathUtils.smoothstep(Math.abs(z),districtSite&&z>0?30:28,32));
    bytes[4*k]=127+190*bank[k];
    bytes[4*k+1]=127+169*wear[k];
    bytes[4*k+2]=255*track;
    bytes[4*k+3]=128+163*drift[k];
  }
  return tile(bytes,n);
}

// A fractured outcrop in the plane of a cliff. Distort the bedding by a
// separate set of faults, then extract slopes and cavity darkening once.
// The wrapped differences let the GPU filter gradients, even on ridges
// that cover less than a pixel. No direct lighting is baked into the rock.
export function bedding(region=0) {
  const size=512,mask=size-1;
  const warp=noise(size,2,[6,13,26,52,105],39331^region);
  const cuts=noise(size,2,[17,35,69,137,239],16744^region);
  const grain=noise(size,2,[43,83,171,251],91233^region);
  const bytes=new Uint8ClampedArray(size*size*4),relief=new Float32Array(size*size);
  const at=(x,z)=>(x&mask)+size*(z&mask);
  // Intersect two families of joints. Each slab carries a planar slope,
  // a mineral tone and a weathered bevel near its nearest neighbour.
  // Wrap the seed index but keep distances in the local, unwrapped cell.
  let seed=381729^region;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function joints(cols,rows) {
    const seeds=Array.from({length:cols*rows},()=>({
      x:.18+.64*rand(),y:.18+.64*rand(),u:rand()-.5,v:rand()-.5,tint:rand()-.5,
    }));
    return (x,z,out)=>{
      const a=x*cols/size,b=z*rows/size;
      const i=Math.floor(a),j=Math.floor(b);
      let first=Infinity,second=Infinity,block,u,v;
      for(let y=j-1;y<=j+1;y++)for(let r=i-1;r<=i+1;r++) {
        const s=seeds[(r+cols)%cols+cols*((y+rows)%rows)];
        const dx=a-r-s.x,dz=b-y-s.y,d=dx*dx+dz*dz;
        if(d<first){second=first;first=d;block=s;u=dx;v=dz;}
        else if(d<second)second=d;
      }
      out.cut=1/(1+12*(second-first));
      out.height=(block.u*u+block.v*v)*(1-out.cut)-.35*out.cut;
      out.tone=block.tint;
    };
  }
  const faces=joints(18,9),beds=joints(23,39),face={},bed={};
  for(let z=0;z<size;z++)for(let x=0;x<size;x++) {
    const k=at(x,z),t=warp[k],q=cuts[k],g=grain[k];
    const split=cuts[at(x*2+z,z-x)];
    const fault=Math.abs(q+.37*t+.12*g);
    const seam=Math.abs(split+.33*q);
    const gap=1/(1+27*fault),crack=1/(1+21*seam);
    const a=x+7*t+2*q+.8*g,b=z+10*warp[at(z,-x)]+2.4*g;
    faces(a,b,face);
    beds(a,b,bed);
    const cleft=.36*gap+.15*crack+.34*face.cut+.15*bed.cut;
    relief[k]=.8*t+.49*q+.39*g-.76*gap-.31*crack+1.93*face.height+.74*bed.height;
    bytes[4*k+2]=138+59*t+61*q+51*g+58*face.tone+29*bed.tone-93*cleft;
    bytes[4*k+3]=175-212*cleft;
  }
  for(let z=0;z<size;z++)for(let x=0;x<size;x++) {
    const k=at(x,z);
    const l=relief[at(x-1,z)],r=relief[at(x+1,z)],b=relief[at(x,z-1)],t=relief[at(x,z+1)];
    bytes[4*k]=128+152*(l-r);
    bytes[4*k+1]=128+152*(b-t);
    bytes[4*k+3]+=88*(relief[k]-.25*(l+r+b+t));
  }
  return tile(bytes,size);
}
