import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {buildRings,stride} from '../presentation/planet-rings.js';
import {noise} from '../presentation/sea-noise.js';
import {grid} from '../examples/descent/site.js';
import {nearGround,refineRelief,terrainJob} from '../examples/descent/geography.js';
import {worldFrame} from '../examples/descent/world.js';
import {createFooting} from '../examples/descent/footing.js';
import {refineTerrain} from '../src/terrain-refine.js';

test('a coincident knot copies only the parent position and retains the finer slope and blend',()=>{
  let calls=0;
  const config={...grid,levels:6,
    height(x,z){calls++;return .4*Math.cos(x-z*z)+.27*Math.sin(z*x);}};
  const reference=buildRings(config),cost=calls;
  calls=0;
  const shared=buildRings({...config,reuseKnots:true});
  equal(cost-calls,(grid.half+1)**2*(config.levels-1));
  deepEqual(shared,reference);
});

test('near props read the exact uncollapsed mesh across all local LOD joins before mountain refinement',()=>{
  const height=(x,z)=>34+12*Math.sin(x*.021)*Math.cos(z*.051)+.6*Math.cos(x-z);
  const source=buildRings({...grid,height,reuseKnots:true});
  const local=nearGround(source);
  const data=structuredClone(local,{transfer:[local.vertices.buffer,local.annuli.buffer,local.centers.buffer]});
  const complete=refineRelief(source,height);
  const reference=refineTerrain(source,{...grid,height,firstLevel:10,lastLevel:14,
    minElevation:28,tolerance:.001,splitsPerLevel:4700,passes:4});
  deepEqual(complete,reference);
  const near=createFooting({...grid,levels:data.levels},data);
  const full=createFooting(grid,complete),level={level:0,blend:1};
  for(let l=0;l<data.levels;l++){
    const step=grid.minStep*2**l;
    for(const delta of [-.007,0,.007]){
      const x=Math.min(600,step*grid.half+delta);
      for(const [a,b] of [[x,.35*x],[-x,.28*x],[x,-x],[.52*x,-x]]){
        const y=full(a,b,level);
        ok(Number.isFinite(y));
        equal(near(a,b,level),y);
      }
    }
  }
});

test('the 192 m headland follows the source shoreline and the detached planting mesh agrees',t=>{
  const origin=worldFrame(),lod={level:0,blend:1};
  let local;
  const {data}=terrainJob('mesh',origin,{},ground=>{
    local=structuredClone(ground,{transfer:[ground.vertices.buffer,ground.annuli.buffer,
      ground.centers.buffer,...ground.children.filter(Boolean).map(a=>a.buffer)]});
  });
  const near=createFooting({...grid,levels:local.levels},local);
  const full=createFooting(grid,data);
  const n=new Float64Array(3),m=new Float64Array(3);
  // The old 8 m chord stood 1.24 m above its midpoint, creating a
  // false headland on the other side of the site.
  const mid=full(192,-92,lod,n);
  ok(Math.abs(mid-origin.height(192,-92)+(192**2+92**2)/(2*grid.radius))<.001);
  equal(mid,near(192,-92,lod,m));
  deepEqual(m,n);
  let maximum=0;
  for(let x=-192;x<=-190;x+=.125){
    function crossing(h){
      let a=-49,b=-45;
      for(let j=0;j<20;j++){
        const z=(a+b)*.5;
        if(h(z)<0)a=z;else b=z;
      }
      return (a+b)*.5;
    }
    const ref=crossing(z=>origin.height(x,z)-(x*x+z*z)/(2*grid.radius));
    const shore=crossing(z=>{
      const y=full(x,z,lod,n);
      equal(near(x,z,lod,m),y);
      deepEqual(m,n);
      return y;
    });
    maximum=Math.max(maximum,Math.abs(ref-shore));
  }
  t.diagnostic('maximum shoreline error on the inner 2 m: '+maximum.toFixed(3)+' m');
  ok(maximum<.085);
});

function coastlineError({vertices:v,annuli:ids,blockEnds},first,last,height) {
  // Integrate the height residual along the zero contour of each face.
  // Weight by segment length so subdividing an easy stretch does not
  // artificially reduce the error of a neighbouring headland.
  let error=0,distance=0;
  const source=(i,k)=>v[i+k]*(2*grid.radius)/(2*grid.radius+v[i+1]+v[i+3]);
  for(let i=blockEnds[first-1].at(-1);i<blockEnds[last].at(-1);i+=3){
    let x,z;
    for(let k=0;k<3;k++){
      const a=ids[i+k]*stride,b=ids[i+(k+1)%3]*stride;
      if((v[a+3]>0)===(v[b+3]>0))continue;
      const t=v[a+3]/(v[a+3]-v[b+3]);
      const u=source(a,0)*(1-t)+source(b,0)*t,w=source(a,2)*(1-t)+source(b,2)*t;
      if(x===undefined){x=u;z=w;continue;}
      const length=Math.hypot(u-x,w-z);
      error+=length*Math.abs(height((x+u)*.5,(z+w)*.5));
      distance+=length;
    }
  }
  return error/distance;
}

test('flight resolves offshore headlands with the existing mountain budget',t=>{
  const origin=worldFrame(39,-84);
  const source=buildRings({...grid,height:origin.height,reuseKnots:true});
  const {data,tiles}=terrainJob('mesh',origin,{});
  // A submerged block can be visible up to the curved sea horizon
  // even when the seabed itself lies entirely below the frustum.
  const v=data.vertices;
  let submerged=0;
  const horizonSquared=2*grid.radius; // eye one metre above the surface
  for(const block of tiles.blocks.slice(tiles.begin[10],tiles.begin[17])){
    for(const id of block.indices)for(const offset of [0,8]){
      const k=id*stride+offset,r2=v[k]**2+v[k+2]**2;
      if(v[k+3]<0 && r2>=.64*horizonSquared){
        ok(block.max[1]>=-r2/(2*grid.radius)-.025);
        submerged++;
      }
    }
  }
  ok(submerged>0);
  const start=data.blockEnds[9].at(-1),end=data.blockEnds[17].at(-1);
  ok(end-start<=8*source.ringLength+6*5*4700);
  const unrefined={...source,blockEnds:Array.from({length:grid.levels},(_,i)=>[(i+1)*source.ringLength])};
  for(const [first,last] of [[10,12],[13,14],[15,17]]){
    const coarse=coastlineError(unrefined,first,last,origin.height);
    const fine=coastlineError(data,first,last,origin.height);
    t.diagnostic('mean coastal height residual, rings '+first+'–'+last+': '+coarse.toFixed(2)+' m -> '+fine.toFixed(2)+' m');
    ok(fine<coarse*.75);
  }
});

test('the 2D interpolation cache is byte-identical across repeats, wraps and skipped lattice rows',()=>{
  const side=32,bands=[1,3,7,10,19,32,41,97];
  let seed=-3983;
  const output=noise(side,2,bands,seed),reference=new Float32Array(side*side);
  let gain=1;
  const mix=(a,b,t)=>a+(b-a)*t;
  const smooth=t=>t*t*(3-2*t);
  for(const n of bands){
    const lattice=Float32Array.from({length:n*n},()=>{
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296-.5;
    });
    for(let y=0;y<side;y++)for(let x=0;x<side;x++){
      const u=x*n/side,v=y*n/side,i=Math.floor(u),j=Math.floor(v);
      const sample=r=>mix(lattice[r*n+i],lattice[r*n+(i+1)%n],smooth(u-i));
      reference[x+y*side]+=gain*mix(sample(j),sample((j+1)%n),smooth(v-j));
    }
    gain*=.53;
  }
  deepEqual(output,reference);
});
