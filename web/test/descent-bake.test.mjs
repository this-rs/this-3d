import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {buildRings} from '../presentation/planet-rings.js';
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
