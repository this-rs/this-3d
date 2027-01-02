import test from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {createPlacement,climate} from '../examples/descent/placement.js';
import {radius} from '../examples/descent/site.js';
import {PerspectiveCamera} from 'three';
import {createHabitat,plantPatches} from '../examples/descent/habitat.js';
import {birdTracks,birdPose} from '../examples/descent/habitat-birds.js';
import {nestPatch} from '../examples/descent/habitat-nest.js';

const tracks=origin=>birdTracks(origin,createPlacement(origin));

test('fishing flocks need both shallow water and dry ground, hawks a high ledge',()=>{
  const lake=worldFrame(),routes=tracks(lake);
  equal(tracks(worldFrame(0,180)).length,0);
  for(const leader of routes.filter(t=>!t.rank)){
    const {roost,species,seed,size}=leader;
    const {x,z}=roost.centre,y=lake.height(x,z);
    const group=routes.filter(t=>t.seed===seed);
    equal(group.length,size);
    ok(group.every(t=>t.roost===roost));
    const {guard,data}=nestPatch(roost,lake.height);
    ok(data.every(Number.isFinite));
    ok(y>.38);
    if(species==='tern'){
      ok(leader.food>=3/20&&roost.slope<.26&&y<3.2);
      ok(guard.y>y&&guard.y<y+.2);
      ok(size>=2);
      for(const time of [0,4,43,3600]){
        const poses=group.map(t=>birdPose(t,time));
        for(let i=1;i<poses.length;i++){
          const a=poses[i-1],b=poses[i],d=Math.hypot(a.x-b.x,a.z-b.z);
          ok(d>2&&d<4);
        }
      }
    }else{
      equal(species,'hawk');
      ok(y>5);
      equal(size,1);
      equal(guard,null);
    }
  }
});

test('fruit eaters and broad leaves occupy the wet tropics, rosettes the dry belt',()=>{
  const wet=worldFrame(4,122),dry=worldFrame(32,50),cool=worldFrame(-53,-100.27);
  const patches=origin=>new Set([...plantPatches(origin,origin.height).values()].map(p=>p.kind));
  const rain=patches(wet),steppe=patches(dry);
  ok(rain.has('torch')&&!rain.has('rosette'));
  ok(steppe.has('rosette')&&!steppe.has('torch'));
  ok(!patches(cool).has('torch'));
  const tanagers=origin=>tracks(origin).filter(t=>t.species==='tanager');
  equal(tanagers(dry).length+tanagers(cool).length,0);
  const birds=tanagers(wet);
  ok(birds.length>0);
  for(const track of birds){
    const {roost,centre,size}=track;
    const {x,z}=roost.centre;
    ok(climate(centre).tropical>0);
    ok(size>=2);
    const patch=nestPatch(roost,wet.height);
    ok(patch.guard.y>wet.height(x,z)+1.3);
    ok(patch.data.every(Number.isFinite));
    for(let i=0;i<36;i++){
      const p=birdPose(track,i*.9);
      ok(p.y>wet.height(p.x,p.z)+1);
    }
  }
});

test('the far chart preserves the same broods, orbit and nest after a change of origin',()=>{
  const a=worldFrame(4,122),other=a.location(11,radius-170/(4*radius),-7);
  const b=worldFrame(other.lat,other.lon),near=tracks(b);
  let shared=0;
  for(const t of tracks(a)){
    if(Math.hypot(t.centre.x,t.centre.z)>160)continue;
    const q=near.find(v=>v.seed===t.seed&&v.rank===t.rank);
    ok(q);
    deepEqual([q.species,q.phase,q.roost.centre.u,q.roost.centre.v],
      [t.species,t.phase,t.roost.centre.u,t.roost.centre.v]);
    const p=birdPose(t,50),r=birdPose(q,50);
    const location=(frame,v)=>frame.location(v.x,radius-(v.x*v.x+v.z*v.z)/(4*radius),v.z);
    const s=location(a,p),d=location(b,r);
    ok(Math.abs(s.lat-d.lat)+Math.abs(s.lon-d.lon)<1e-8);
    shared++;
  }
  ok(shared>5);
});

test('a folded adult watches over the cup without rebuilding its supports',()=>{
  const origin=worldFrame(4,122),camera=new PerspectiveCamera(54,16/9,.12,10000);
  const {roost}=tracks(origin).find(t=>t.species==='tanager');
  const {x,z}=roost.centre,{guard}=nestPatch(roost,origin.height);
  const habitat=createHabitat({origin,groundAt:origin.height,uniforms:{seconds:{value:0}}});
  try{
    camera.position.set(x,guard.y,z+1);
    habitat.update(1.7,camera,0);
    const [plants,birds]=habitat.group.children;
    const buffer=plants.geometry.attributes.blade.data,version=buffer.version;
    ok(buffer.array.subarray(0,16*plants.geometry.instanceCount).some((v,i)=>i%16===11&&v===4));
    const motion=birds.geometry.attributes.motion;
    let guardIndex=-1;
    for(let i=0;i<birds.count;i++){
      const m=birds.instanceMatrix.array;
      if(Math.hypot(m[16*i+12]-x,m[16*i+13]-guard.y,m[16*i+14]-z)<.001)guardIndex=i;
    }
    ok(guardIndex>=0);
    equal(motion.getW(guardIndex),5);
    const gaze=motion.getX(guardIndex);
    habitat.update(1.7,camera,.75);
    ok(motion.getX(guardIndex)!==gaze);
    equal(buffer.version,version);
  }finally{habitat.dispose();}
});

test('hunting circuits and ledges remain separated across overlapping search windows',()=>{
  const origin=worldFrame(-53,-100.27);
  const hawks=frame=>tracks(frame).filter(t=>t.hawk);
  const local=hawks(origin);
  ok(local.length>=2);
  for(const a of local)for(const b of local){
    if(a===b)continue;
    for(const [p,q] of [[a.centre,b.centre],[a.roost.centre,b.roost.centre]])
      ok(Math.hypot(p.x-q.x,p.z-q.z)>=200);
  }
  const pos=origin.location(20,radius-4000/(4*radius),60);
  const moved=hawks(worldFrame(pos.lat,pos.lon));
  for(const a of local)ok(moved.some(b=>a.seed===b.seed));
  for(const b of moved)if(Math.hypot(b.centre.x+20,b.centre.z+60)<245)
    ok(local.some(a=>a.seed===b.seed));
  equal(hawks(worldFrame(23,106.5)).length,0);
});
