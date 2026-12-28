import test from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {radius as R} from '../examples/descent/site.js';
import {createPlacement,groveSites} from '../examples/descent/placement.js';
import {bakeForest} from '../examples/descent/forest.js';
import {bakeTreeline} from '../examples/descent/treeline.js';
import {bakeGrove} from '../examples/descent/grove.js';

const sun=new Vector3(.748,.36,-.567).normalize();
const flat=()=>46;

function neighbour(frame,east=7,south=2){
  const pos=frame.location(east,R-(east*east+south*south)/(4*R),south);
  return worldFrame(pos.lat,pos.lon);
}

// Independently transport a horizontal point and the site +x vector
// between camera frames via the unit sphere.
function transport(a,b,x,z){
  const d=(x*x+z*z)/(4*R*R),k=1/(1+d),h=R*(1-d);
  const w=[0,1,2].map(i=>k*(x*a.basis[i]+h*a.basis[3+i]+z*a.basis[6+i]));
  const dot=j=>w.reduce((sum,c,i)=>sum+c*b.basis[j+i],0);
  const scale=2*R/(R+dot(3));
  return [scale*dot(0),scale*dot(6)];
}

test('geographic cells cross the two chart seams, poles and date line without a second copy',()=>{
  for(const [lat,lon] of [[0,90],[0,-90],[-90,0],[90,0],[0,180],[-45,-128]]){
    const first=worldFrame(lat,lon),next=neighbour(first),map=createPlacement(next);
    const records=frame=>{
      const sites=groveSites(createPlacement(frame));
      return [...sites.pines,...sites.aspen,...sites.stones];
    };
    const nearby=new Map(records(next).map(p=>[p.seed,p]));
    let count=0;
    for(const p of records(first)){
      const [x,z]=transport(first,next,p.x,p.z);
      if(Math.hypot(x,z)>(p.r?26:23)-.00001)continue;
      const q=nearby.get(p.seed);
      ok(q,'lost a shared root');
      ok(Math.hypot(q.x-x,q.z-z)<2e-8);
      deepEqual([p.u,p.v,p.h,p.r,p.chip,p.near],[q.u,q.v,q.h,q.r,q.chip,q.near]);
      ok(Math.abs(Math.cos(map.rotation(x,z)-q.turn)-1)<1e-12);
      count++;
    }
    ok(count>100);
  }
});

test('the original lake trees, rock facets and leaf variants survive a new landing',()=>{
  const first=worldFrame(),next=neighbour(first);
  function snapshot(origin){
    const {timber,stones,leaves}=bakeGrove(flat,sun,null,origin.seed,flat,origin);
    return [timber.buffers,stones.buffers,leaves].map(({position,anchor,open})=>{
      const roots=new Map();
      for(let i=0;i<anchor.length;i+=3){
        const x=anchor[i],z=anchor[i+2],key=x+','+z;
        if(!roots.has(key))roots.set(key,{x,z,vertices:0,dx:position[i]-x,dz:position[i+2]-z,variant:open?.[2*i/3+1]});
        roots.get(key).vertices++;
      }
      return [...roots.values()];
    });
  }
  const original=snapshot(first),moved=snapshot(next);
  for(let i=0;i<original.length;i++){
    ok(original[i].length>5);
    for(const p of original[i]){
      const [x,z]=transport(first,next,p.x,p.z);
      const q=moved[i].find(t=>Math.hypot(t.x-x,t.z-z)<1e-5);
      ok(q);
      equal(p.vertices,q.vertices);
      equal(p.variant,q.variant);
      const [tipX,tipZ]=transport(first,next,p.x+p.dx,p.z+p.dz);
      ok(Math.hypot(q.x+q.dx-tipX,q.z+q.dz-tipZ)<1e-5);
    }
  }
});

test('forest roots, traits and distant crown forms remain fixed across a nearby landing',()=>{
  const first=worldFrame(),next=neighbour(first);
  for(const stride of [16,8]){
    const sample=frame=>stride===16?bakeForest(flat,sun,frame).packed:bakeTreeline(null,sun,frame,flat).all;
    const a=sample(first),b=sample(next);
    const byHeight=new Map();
    for(let i=0;i<b.length;i+=stride){
      if(!byHeight.has(b[i+3]))byHeight.set(b[i+3],[]);
      byHeight.get(b[i+3]).push(i);
    }
    let count=0;
    for(let i=0;i<a.length;i+=stride){
      const [x,z]=transport(first,next,a[i],a[i+2]);
      if(Math.hypot(x,z)>(stride===16?384:4290))continue;
      const j=byHeight.get(a[i+3])?.find(j=>Math.hypot(b[j]-x,b[j+2]-z)<.0006);
      ok(j!==undefined,'missing projected tree');
      if(stride===16){
        for(const k of [6,8,11,15])equal(a[i+k],b[j+k]);
        const [u,v]=transport(first,next,a[i]+a[i+4],a[i+2]+a[i+5]);
        ok(Math.hypot(b[j+4]-(u-x),b[j+5]-(v-z))<1e-6);
      }else for(const k of [5,6,7])equal(a[i+k],b[j+k]);
      count++;
    }
    ok(count>500);
  }
});
