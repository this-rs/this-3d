import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {solveSurfaceRunoff} from '@this-rs/3d/planet-geology';
import {terrainLight} from '../examples/descent/geography.js';
import {worldFrame} from '../examples/descent/world.js';
import {bakeTerrainLight} from '../src/terrain-light.js';

const drainTerrain=(elevation,size,spacing,rainfall)=>solveSurfaceRunoff({elevation,size,spacing,rainfall});
const grid=(size,height)=>Float32Array.from({length:size*size},
  (_,k)=>height(k%size,Math.floor(k/size)));

function balance(result){
  const {rainfall,absorbed,ponded,outflow,eroded,settled,exported}=result;
  ok(Math.abs(rainfall-absorbed-ponded-outflow)<1e-10);
  ok(Math.abs(eroded-settled-exported)<1e-12);
  for(const field of [result.water,result.silt])ok(field.every(v=>Number.isFinite(v)&&v>=0));
}

test('surface runoff rejects incomplete beds and invalid storm depths',()=>{
  const valid={size:3,spacing:4,elevation:new Float32Array(9)};
  for(const options of [{size:4},{spacing:0},{rainfall:NaN},{rainfall:-1},
      {elevation:[1,2,3,4,NaN,6,7,8,9]},{elevation:new Float64Array(8)}])
    throws(()=>solveSurfaceRunoff({...valid,...options}),RangeError);
});

test('tributaries converge and release sediment where the valley flattens',()=>{
  const n=13;
  const bed=grid(n,(x,z)=>10+5*Math.abs(x-6)+Math.max((6-z)*5,(6-z)*.2));
  const original=bed.slice(),result=drainTerrain(bed,n,10);
  const {water,silt}=result;
  balance(result);
  deepEqual(bed,original);
  ok(result.outflow>0&&result.exported>0&&result.settled>0);
  ok(water[5*n+6]>2*water[5*n+2]);
  ok(silt[6*n+6]>5*silt[5*n+6]);
  for(let z=1;z<n-1;z++)for(let x=1;x<6;x++){
    ok(Math.abs(water[z*n+x]-water[z*n+n-1-x])<1e-12);
  }
  const dry=drainTerrain(bed,n,10,0);
  balance(dry);
  equal(dry.eroded,0);
  ok(dry.water.every(v=>v===0));
});

test('closed basins retain the excess; opening a lake outlet drains it',()=>{
  const n=17,k=8*n+8;
  const bed=grid(n,(x,z)=>3+Math.hypot(x-8,z-8));
  const closed=drainTerrain(bed,n,10);
  balance(closed);
  equal(closed.outflow,0);
  ok(closed.ponded>0&&closed.silt[k]>0);
  bed[k]=0;
  const open=drainTerrain(bed,n,10);
  balance(open);
  equal(open.ponded,0);
  ok(open.outflow>0&&open.exported>0);
  equal(open.water[k],0);
});

test('opposite edges cannot exchange water, sediment or periodic copies',()=>{
  const n=29;
  const bed=grid(n,(x,z)=>x<7||x>n-8?5+Math.abs(z-13)+x%6:0);
  const a=drainTerrain(bed,n,8);
  for(let z=1;z<n;z++)bed[z*n+3]+=37;
  const b=drainTerrain(bed,n,8);
  balance(a);
  balance(b);
  ok(b.eroded>a.eroded);
  for(let k=0;k<bed.length;k++)if(k%n>n-8){
    equal(a.water[k],b.water[k]);
    equal(a.silt[k],b.silt[k]);
  }
});

test('moving the chart by whole cells preserves a complete catchment in the overlap',()=>{
  const size=41,step=26,sun={x:1,y:.3,z:0};
  const island=(x,z)=>200-Math.hypot(x,z)+36*Math.cos(x/27+z/55);
  const a=terrainLight(island,sun,{size,step});
  const b=terrainLight(island,sun,{size,step,centerX:5*step,centerZ:-3*step});
  let affected=0;
  for(let z=0;z<size-3;z++)for(let x=5;x<size;x++){
    const alpha=a.data[4*(x+z*size)+3];
    equal(alpha,b.data[4*(x-5+(z+3)*size)+3]);
    if(alpha<255)affected++;
  }
  ok(affected>0);
});

test('a rotated light chart reuses one relief query per texel and preserves RGB',()=>{
  const size=41,step=26,sun={x:.748,y:.36,z:-.567};
  for(const [lat,lon] of [[0,0],[10,20],[30,20],[0,180]]){
    const {relief}=worldFrame(lat,lon);
    let queries=0;
    const baked=terrainLight((x,z)=>{queries++;return relief(x,z);},sun,{size,step});
    equal(queries,size*size);
    const baseline=bakeTerrainLight({height:(x,z)=>Math.max(0,relief(x,z)),size,step,sun});
    deepEqual(baked.axis,baseline.axis);
    equal(baked.data.length,baseline.data.length);
    for(let i=0;i<baked.data.length;i++)if(i%4!==3)equal(baked.data[i],baseline.data[i]);
    const rotated=terrainLight(relief,{x:-sun.z,y:sun.y,z:sun.x},{size,step});
    let damp=0;
    for(let z=0;z<size;z++)for(let x=0;x<size;x++){
      const a=baked.data[4*(x+z*size)+3];
      equal(a,rotated.data[4*(z+(size-1-x)*size)+3]);
      if(a<255)damp++;
    }
    if(lon===180)equal(damp,0);
    else ok(damp>0);
  }
});
