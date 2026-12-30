import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {createWaterfront} from '../examples/descent/waterfront.js';
import {parcelPlantingMask} from '../examples/descent/parcel-planting.js';
import {plantPatches} from '../examples/descent/habitat.js';

// A branch-merge witness: #448 physical room and #476's actual parcel
// exclusion must both run, with unchanged records for admitted sprouts.
// This uses real generated waterfront corners, not a synthetic building.
test('physical room and actual source parcel admission compose without changing surviving sprouts',t=>{
  const origin=worldFrame(),sun=new Vector3(.748,.36,-.567).normalize();
  const layer=createWaterfront(origin,origin.height,sun);t.after(()=>layer.dispose());
  const mask=parcelPlantingMask(layer.buildings,{audit:true});
  const admission=()=>({mask,stats:{removed:0,retained:0,removedStrips:0,retainedStrips:0,byParcel:{}}});
  const actual=admission();
  const room=()=>.27;
  let original=0,surviving=0,removed=0;
  for(const building of layer.buildings.filter((_,i)=>i%5===0)){
    const [x,z]=building.corners.reduce(([x,z],[a,b])=>[x+a/4,z+b/4],[0,0]);
    const full=plantPatches(origin,origin.height,x,z,new Map(),room);
    const admitted=plantPatches(origin,origin.height,x,z,new Map(),room,actual);
    for(const [seed,patch] of full){
      original+=patch.data.length/16;
      const next=admitted.get(seed)?.data??new Float32Array();
      surviving+=next.length/16;
      // Each retained strip is an exact ordered subsequence, not a newly
      // regenerated approximation after the building exclusion.
      let i=0;
      for(let j=0;j<next.length;j+=16){
        while(i<patch.data.length&&!next.subarray(j,j+16).every((v,k)=>Object.is(v,patch.data[i+k])))i+=16;
        ok(i<patch.data.length,'retained strip changed');i+=16;
      }
      if(!next.length)removed++;
    }
    for(const seed of admitted.keys())ok(full.has(seed));
    const refused=admission();
    equal(plantPatches(origin,origin.height,x,z,new Map(),()=>0,refused).size,0);
    equal(refused.stats.retained,0);equal(refused.stats.removed,0);
  }
  equal(surviving,actual.stats.retainedStrips);
  equal(original-surviving,actual.stats.removedStrips);
  ok(original>1000&&surviving>1000);
  ok(actual.stats.removed>0,'real parcel exclusion was not exercised');
  ok(mask.stats.checked>1000);
  // Original admission-only signature still behaves like the explicitly
  // specified default physical room; no API downgrade for existing callers.
  const b=layer.buildings[0],x=b.corners[0][0],z=b.corners[0][1];
  const a=admission(),c=admission();
  deepEqual(plantPatches(origin,origin.height,x,z,new Map(),a),plantPatches(origin,origin.height,x,z,new Map(),()=>1,c));
  deepEqual(a.stats,c.stats);
  t.diagnostic(JSON.stringify({parcels:layer.buildings.length,original,surviving,removedStrips:original-surviving,removedSprouts:actual.stats.removed,emptyPatches:removed,metricChecks:mask.stats.checked}));
});
