import test from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {PerspectiveCamera} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {radius} from '../examples/descent/site.js';
import {createPlacement} from '../examples/descent/placement.js';
import {createHabitat,plantPatches} from '../examples/descent/habitat.js';
import {birdTracks,birdPose} from '../examples/descent/habitat-birds.js';

test('plant communities follow the ground and survive moving the landing site',()=>{
  const home=worldFrame(),near=home.location(6,radius-40/(4*radius),-2);
  const a=plantPatches(home,home.height),other=worldFrame(near.lat,near.lon);
  const b=plantPatches(other,other.height);
  deepEqual(new Set([...a.values()].map(q=>q.kind)),new Set(['bloom','fern','oat','rush']));
  let shared=0;
  for(const [seed,{centre,kind,data}] of a){
    ok(data.every(Number.isFinite));
    ok(Math.abs(data[1]+.027-home.height(data[0],data[2]))<.0001);
    if(Math.hypot(centre.x,centre.z)>23)continue;
    const q=b.get(seed);
    ok(q);
    equal(q.kind,kind);
    deepEqual([centre.u,centre.v,centre.sign],[q.centre.u,q.centre.v,q.centre.sign]);
    equal(data.length,q.data.length);
    for(let i=0;i<data.length;i+=16){
      equal(data[i+5],q.data[i+5]); // blade length along the vertical
      equal(data[i+15],q.data[i+15]); // wind phase
    }
    shared++;
  }
  ok(shared>20);
  equal(plantPatches(home,()=>-1).size,0);
  const sea=worldFrame(0,180);
  equal(plantPatches(sea,sea.height).size,0);
});

test('rush fans mix vegetative and flowering shoots rooted at the same grade',()=>{
  const home=worldFrame(),shoots=new Map();
  for(const {kind,data} of plantPatches(home,home.height,0,-34).values()){
    if(kind!=='rush')continue;
    for(let i=0;i<data.length;i+=16){
      const phase=data[i+15],profile=data[i+11];
      if(!shoots.has(phase))shoots.set(phase,{leaves:0,spikes:0,count:0});
      const shoot=shoots.get(phase);
      shoot.count++;
      if(profile===3)shoot.spikes++;
      if(profile===0){
        equal(data[i+3],0);
        ok(Math.abs(data[i+1]+.027-home.height(data[i],data[i+2]))<.0001);
        shoot.leaves++;
      }
    }
  }
  const fans=[...shoots.values()];
  ok(fans.some(s=>s.spikes===0)&&fans.some(s=>s.spikes===1));
  ok(fans.every(s=>s.count<=9 && s.leaves>=6));
});

test('birds bank along their velocity, articulate the wings and clear the terrain',()=>{
  const origin=worldFrame(),tracks=birdTracks(origin,createPlacement(origin));
  ok(tracks.some(t=>t.hawk)&&tracks.some(t=>!t.hawk));
  for(const track of tracks){
    let strokes=0,glides=0;
    for(let i=0;i<180;i++){
      const time=i*.13,p=birdPose(track,time),q=birdPose(track,time+.001);
      const dx=q.x-p.x,dz=q.z-p.z;
      const speed=Math.hypot(dx,dz)*1000;
      ok(speed>4&&speed<16);
      ok(Math.cos(p.yaw-Math.atan2(dx,dz))>.99999);
      ok(Math.abs(p.bank)<1.1&&p.bank*track.rate>0);
      ok(p.y>Math.max(0,origin.height(p.x,p.z))+1);
      if(Math.abs(p.shoulder-p.wrist)>.25)strokes++;
      if(p.arm===.038)glides++;
    }
    ok(strokes>0&&glides>0);
  }
});

test('two shared draws, stationary vegetation buffer, deterministic return after walking',()=>{
  const origin=worldFrame(),uniforms={seconds:{value:0}};
  const camera=new PerspectiveCamera(54,16/9,.12,10000);
  const habitat=createHabitat({origin,groundAt:origin.height,uniforms});
  function frame(z){
    camera.position.set(0,Math.max(0,origin.height(0,z))+1.7,z);
    camera.rotation.x=-.105;
    habitat.update(1.7,camera);
  }
  try{
    frame(0);
    const [plants,birds]=habitat.group.children;
    equal(habitat.group.children.length,2);
    ok(birds.count>0&&plants.geometry.instanceCount>0);
    const buffer=plants.geometry.attributes.foot.data,version=buffer.version;
    const snapshot=()=>buffer.array.slice(0,buffer.stride*plants.geometry.instanceCount);
    const roots=snapshot(),poses=birds.instanceMatrix.array.slice(0,16*birds.count);
    ok(roots.every(Number.isFinite)&&poses.every(Number.isFinite));
    uniforms.seconds.value=.3;
    frame(0);
    equal(buffer.version,version);
    ok(poses.some((v,i)=>birds.instanceMatrix.array[i]!==v));
    frame(-34);
    ok(buffer.version>version);
    frame(-80);
    uniforms.seconds.value=0;
    frame(0);
    deepEqual(snapshot(),roots);
    deepEqual(birds.instanceMatrix.array.slice(0,16*birds.count),poses);
    habitat.update(500,camera);
    equal(habitat.group.visible,false);
  }finally{habitat.dispose();}
});
