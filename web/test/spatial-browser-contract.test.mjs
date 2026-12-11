import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {pickSceneObject} from '@this-rs/3d/three';
import {makeSpatialTrace,phases} from '../examples/spatial-browser-contract/trace.mjs';

test('a visual selection maps to a committed body ID without conflating the visual envelope and the physical gap',async()=>{
  const api={createWorld,buildSceneV2,pickSceneObject};
  const trace=await makeSpatialTrace(api);
  deepEqual(await makeSpatialTrace(api,{restoreAt:[4,8]}),trace);
  for(const [i,{position,probes}] of trace.entries()){
    const tick=phases[i].tick,x=-2+Math.min(tick,8)*.5;
    deepEqual(position,[x,2,0]);
    const [left,gap,right,badge,empty]=probes;
    for(const [i,hit] of [left,right].entries()){
      equal(hit.render.id,'panel');
      equal(hit.ray.id,'panel');
      equal(hit.ray.tick,tick);
      equal(hit.sweep.tick,tick);
      equal(hit.sweep.part,i);
      deepEqual(hit.overlap,{tick,hits:[{id:'panel',mode:'kinematic',parts:[i]}],truncated:false});
      ok(Math.abs(hit.render.point[2]-.2)<1e-6&&Math.abs(hit.ray.point[2]-.2)<1e-6);
      ok(Math.abs(hit.sweep.center[2]-.3)<2e-5,'sweep reports sphere centre, not the face');
    }
    equal(gap.render.id,'panel');
    equal(badge.render.id,'badge');
    equal(empty.render,null);
    for(const hit of [gap,badge,empty]){
      equal(hit.ray,null);equal(hit.sweep,null);
      deepEqual(hit.overlap,{tick,hits:[],truncated:false});
    }
  }
});
