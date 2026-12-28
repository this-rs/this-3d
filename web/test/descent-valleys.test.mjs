import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {globalHeight,worldFrame} from '../examples/descent/world.js';

// Measure a continuous section from its local minimum to the first
// crossing on each bank, avoiding separate catchments behind a divide.
function section(frame,dx,dz){
  const samples=Array.from({length:241},(_,i)=>frame.relief((i-120)*dx,(i-120)*dz));
  const low=Math.min(...samples.slice(80,161)),center=samples.indexOf(low);
  return rise=>{
    let left=center,right=center;
    while(left>0&&samples[left]<low+rise)left--;
    while(right<240&&samples[right]<low+rise)right++;
    ok(left>0&&right<240,'both flanks should reach the requested level');
    return (right-left)*Math.hypot(dx,dz);
  };
}

test('a cold trough has a broader floor relative to its shoulders than a fluvial section',()=>{
  const ice=section(worldFrame(-49,155),0,25);
  const river=section(worldFrame(8,149),25,0);
  ok(ice(100)>950&&river(100)<450);
  ok(ice(100)/ice(500)>.38);
  ok(river(100)/river(500)<.33);
  ok(ice(30)>2.5*river(30));
});

test('a cross-range transect finds side incisions above the main valley bed',()=>{
  const {relief}=worldFrame(8,149);
  const h=Array.from({length:81},(_,i)=>relief((i-40)*200,2500));
  const beds=[];
  for(let i=6;i<h.length-6;i++){
    const left=Math.max(...h.slice(i-6,i)),right=Math.max(...h.slice(i+1,i+7));
    if(h[i]===Math.min(...h.slice(i-5,i+6))&&Math.min(left,right)>h[i]+200)beds.push(h[i]);
  }
  ok(beds.length>=3);
  const lowest=Math.min(...beds);
  ok(beds[0]>lowest+400&&beds.at(-1)>lowest+400);
});

test('overlapping charts retain their coastal shelves and the forest close-ups keep their anchors',()=>{
  // Here a high inland fold in one chart overlaps a submerged shelf
  // in the other. The glacier must not cut a new hole to the sea.
  equal(globalHeight(.27497249867925677,.07977519999999999,.9581367556017493),475.0419452450079);
  for(const [lat,lon,height] of [
    [39,-84,135.82533579747673],[10,20,91.89701790258486],
    [-63,-174,362.85759437647084],[-48,-140,345.882042226423],[4,122,268.16714241695814],
  ])ok(Math.abs(worldFrame(lat,lon).height(0,0)-height)<1e-5);
});
