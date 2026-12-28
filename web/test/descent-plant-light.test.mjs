import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {buildRings} from '../presentation/planet-rings.js';
import {grid} from '../examples/descent/site.js';
import {crownShadow,growingSun,plantLight,plantWeather} from '../examples/descent/plant-light.js';
import {bakeForest} from '../examples/descent/forest.js';
import {bakeTreeline} from '../examples/descent/treeline.js';
import {bakeGrove} from '../examples/descent/grove.js';

const dusk=new Vector3(1,0,0),night=new Vector3(-.6,-.8,0);
test('low sun warms transmitted light and night retains only a cool diffuse floor and contact',()=>{
  deepEqual(plantLight(growingSun).value.toArray(),[1,1,1,1]);
  const gold=plantLight({y:.13}).value,dark=plantLight(night).value;
  ok(gold.x>gold.y && gold.y>gold.z);
  ok(dark.x>0 && dark.x<dark.y && dark.y<dark.z && dark.z<.25);
  for(const y of [-1,-.8,-1e-10,0,1e-10,.06,.12,.36,1]){
    const {inverse,strength}=crownShadow({y});
    ok(inverse>0 && inverse<=5);
    ok(strength>=0 && strength<=1);
    equal(plantLight({y}).value.w,strength);
    if(y<=0)equal(strength,0);
    if(y>=.12)equal(strength,1);
  }
});

test('the eye opens once in a wood, whether a plant is exposed by its own shader or not',()=>{
  const shown=plantLight(growingSun),raw=plantLight(growingSun);
  const materials=[{uniforms:{plantDay:shown,dayExposure:{value:1}}},{uniforms:{plantDay:raw}}];
  const light=plantWeather({traverse:visit=>materials.forEach(material=>visit({material}))});
  light(0,1.6);
  deepEqual(shown.value.toArray(),[1,1,1,1]);
  ok(Math.abs(raw.value.x**2.2-1.6)<1e-9&&raw.value.w===1);
  light(.5,1);
  deepEqual(raw.value.toArray(),shown.value.toArray());
  light(0,1);
  deepEqual(raw.value.toArray(),[1,1,1,1]);
});

test('the forest bakes one growth history across hours while its projected shadow turns',()=>{
  const hill=(x,z)=>Math.hypot(x+221,z-75)<17?120:-Infinity;
  const day=bakeForest(hill,growingSun),west=bakeForest(hill,new Vector3(-.8,.6,0));
  const low=bakeForest(hill,dusk),dark=bakeForest(hill,night);
  ok(day.packed.length>3*16);
  for(const other of [west,low,dark]){
    deepEqual(other.packed,day.packed);
    deepEqual(other.growth,day.growth);
    deepEqual(other.obstacles,day.obstacles);
  }
  notDeepEqual(day.shade,west.shade);
  deepEqual(low.shade,dark.shade);
  ok(dark.shade.some(x=>x<255));
  ok(dark.shade.filter(x=>x<255).length<day.shade.filter(x=>x<255).length);
});

test('treeline projection remains finite at zero elevation and shade cannot reseed the slopes',()=>{
  const mesh=buildRings({...grid,half:16,levels:1,minStep:45,height:x=>60+.06*x});
  const day=bakeTreeline(mesh,growingSun),low=bakeTreeline(mesh,dusk),dark=bakeTreeline(mesh,night);
  deepEqual(low.shade,dark.shade);
  notDeepEqual(day.shade,dark.shade);
  ok(day.all.length>0);
  equal(day.all.length,low.all.length);
  for(let k=0;k<day.all.length;k++){
    if(k%8===4)equal(low.all[k],0);
    else equal(day.all[k],low.all[k]);
  }
});

test('hourly light changes colour without moving limbs, resowing grass or changing the meadow budget',()=>{
  const height=()=>6;
  const day=bakeGrove(height,growingSun),dark=bakeGrove(height,night);
  deepEqual(day.timber.buffers.position,dark.timber.buffers.position);
  deepEqual(day.leaves.position,dark.leaves.position);
  deepEqual(day.branches,dark.branches);
  notDeepEqual(day.pixels,dark.pixels);
  for(const i of [0,1]){
    const a=day.grass[i],b=dark.grass[i];
    deepEqual(a.records,b.records);
    deepEqual(a.radii,b.radii);
    ok(a.data.length>0);
    equal(a.data.length,b.data.length);
    let relit=0;
    for(let k=0;k<a.data.length;k++){
      if(k%12>=8 && k%12<=10)relit+=Number(a.data[k]!==b.data[k]);
      else equal(a.data[k],b.data[k]);
    }
    ok(relit>100);
  }
});
