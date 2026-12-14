import {ok} from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

const L=4, H=.08, g=9.81, T=.25;
const c=Math.sqrt(g*H), root2=Math.SQRT2;
const wrap=s=>((s%L)+L)%L;

// A periodic strip initially wet for 1 < (x+z) mod L < 3.
// Rotating the flat-bed Saint-Venant equations gives two independent
// Ritter fans (opposite normals) before either reaches its neighbour.
function point(s,t){
  const phase=wrap(s);
  const sign=phase<2?-1:1;
  const distance=sign*(phase-(sign<0?1:3))/root2;
  if(distance<=-c*t)return [H,0];
  if(distance>=2*c*t)return [0,0];
  const xi=distance/t, h=(2*c-xi)**2/(9*g);
  return [h,sign*h*(2/3)*(xi+c)/root2];
}
function average(s,dx,t){
  // The sum of the two uniform cell coordinates has triangular density.
  // Cut at its kink and all fan interfaces; 3-point Gauss is exact on
  // each piece (triangular density times cubic discharge, degree <= 4).
  const cuts=[s,s+dx,s+2*dx];
  for(const period of [0,L,2*L])for(const x of [
    0,1-2*c*t*root2,1+c*t*root2,2,3-c*t*root2,3+2*c*t*root2
  ])if(period+x>s&&period+x<s+2*dx)cuts.push(period+x);
  cuts.sort((a,b)=>a-b);
  const integrated=[0,0];
  for(let i=1;i<cuts.length;i++){
    const half=(cuts[i]-cuts[i-1])/2, mid=cuts[i-1]+half;
    for(const [x,w] of [[-Math.sqrt(.6),5/9],[0,8/9],[Math.sqrt(.6),5/9]]){
      const p=mid+half*x;
      const weight=w*half*Math.min(p-s,s+2*dx-p)/(dx*dx);
      const ref=point(p,t);
      for(let j=0;j<2;j++)integrated[j]+=weight*ref[j];
    }
  }
  return integrated;
}
function run(n){
  const dx=L/n, depth=Array.from({length:n*n},(_,i)=>average((i%n+Math.floor(i/n))*dx,dx,0)[0]);
  const world=createShallowWater2D({nx:n,nz:n,dx,dz:dx,gravity:g,depth,allowDry:true});
  const volume=h=>h.reduce((a,b)=>a+b,0)*dx*dx;
  const initial=H*L*L/2;
  ok(Math.abs(volume(depth)-initial)<1e-12);
  for(let i=0;i<25;i++){
    world.advance(T/25);
    const {depth,dischargeX,dischargeZ}=world.state();
    ok(Math.abs(volume(depth)-initial)<1e-12);
    ok(depth.every((h,j)=>h>=0&&(h!==0||(dischargeX[j]===0&&dischargeZ[j]===0))));
  }
  const state=world.state(), error=[0,0,0];
  let maxTransverse=0, exactVolume=0;
  for(let i=0;i<n*n;i++){
    const ref=average((i%n+Math.floor(i/n))*dx,dx,T);
    exactVolume+=ref[0]*dx*dx;
    error[0]+=Math.abs(state.depth[i]-ref[0])/(n*n);
    error[1]+=Math.abs(state.dischargeX[i]-ref[1])/(n*n);
    error[2]+=Math.abs(state.dischargeZ[i]-ref[1])/(n*n);
    maxTransverse=Math.max(maxTransverse,Math.abs(state.dischargeX[i]-state.dischargeZ[i]));
  }
  ok(Math.abs(exactVolume-initial)<1e-12);
  return {error,maxTransverse};
}
test('oblique dry fronts resolve both discharge components against a rotated exact strip',t=>{
  const coarse=run(24), medium=run(48), fine=run(96);
  t.diagnostic(JSON.stringify({coarse,medium,fine}));
  for(let i=0;i<3;i++){
    ok(medium.error[i]<.85*coarse.error[i]);
    ok(fine.error[i]<.85*medium.error[i]);
  }
  ok(fine.error[0]<.0022 && fine.error.slice(1).every(v=>v<.001));
  ok(fine.maxTransverse<1e-13);
});
