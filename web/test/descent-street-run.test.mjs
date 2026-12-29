import test from 'node:test';
import {equal,ok,throws} from 'node:assert/strict';
import {streetDeck,streetObstacles} from '../examples/descent/district-walk.js';
import {createWalker,advanceWalker} from '../examples/descent/walk.js';
import {streetArrays} from '../examples/descent/district-mesh.js';
import {embedDistrict} from '../examples/descent/district-page.mjs';
import {streetBlocks} from '../examples/descent/district.js';

const plan={
  version:1,vertexCount:6,indexCount:6,curbHeight:.15,trees:[],
  streets:[{from:[0,-94],to:[0,94],width:11,sidewalk:3.5},{from:[-76,0],to:[76,0],width:10,sidewalk:3}],
  grading:[{x:0,z:0,halfX:24,halfZ:94}],
  collisions:[{x:10,z:-22,halfX:1,halfZ:8},{x:-4,z:-15,halfX:.9,halfZ:2}],
  groups:['road','window'].map((kind,i)=>({kind,start:i*3,count:3,roughness:.7,metalness:0,emission:0})),
};
globalThis.__NADIR_DISTRICT__=plan;
const {sceneStart}=await import('../examples/descent/scene-start.js');
const {districtSite:site}=await import('../examples/descent/district-site.js');
delete globalThis.__NADIR_DISTRICT__;

test('one shared upload with distinct block bounds and complete index ranges',()=>{
  const bytes=new Uint8Array(132);
  new Float32Array(bytes.buffer,0,18).set([0,0,0,5,0,0,0,1,0, 60,0,0,66,0,0,60,2,0]);
  new Uint32Array(bytes.buffer,108).set([0,1,2,3,4,5]);
  const blocks=streetBlocks(plan,bytes);
  equal(blocks.length,2);
  equal(blocks[0].attributes.position,blocks[1].attributes.position);
  equal(blocks[1].boundingBox.min.x,60);
  equal(blocks[0].boundingBox.max.x,5);
  equal(blocks[0].index.count+blocks[1].index.count,6);
  equal(blocks[1].attributes.coating.getX(3),6);
  for(const g of blocks)g.dispose();
  const html='<main><option value="#jogging">';
  equal(embedDistrict(html),html);
  const page=embedDistrict(html,{plan,bytes});
  ok(!page.includes('data-pedestrian')&&!page.includes('#passants-ville'));
  throws(()=>embedDistrict(html,{plan,bytes,people:[bytes]}),/GLB/);
  throws(()=>embedDistrict(html,{plan,bytes,people:[bytes,bytes,bytes]}),/two local/);
  ok(page.includes('id="nadir-district"')&&page.includes('#course-ville'));
  for(const name of ['#peau-ville','#profil-ville','#cou-ville'])ok(page.includes('value="'+name+'"'));
  throws(()=>streetArrays({...plan,version:2},bytes));
  throws(()=>streetArrays({...plan,groups:[]},bytes));
  throws(()=>streetArrays(plan,bytes.subarray(1)));
  bytes[108]=12;
  throws(()=>streetArrays(plan,bytes));
});

test('the same subject stays in place for both close-ups in the street',()=>{
  const pose=sceneStart('#portrait-ville');
  const front=sceneStart('#peau-ville'),side=sceneStart('#profil-ville');
  for(const view of [front,side]){
    for(const key of ['x','z','heading','third'])equal(view[key],pose[key]);
    equal(view.detail,3);
  }
  ok(Math.abs(front.yaw-side.yaw)>.6);
});

test('the neck view is orthogonal to the face, with room for the shoulders',()=>{
  const front=sceneStart('#peau-ville'),profile=sceneStart('#cou-ville');
  for(const key of ['x','z','heading','third'])equal(profile[key],front[key]);
  ok(Math.abs(Math.cos(profile.yaw-front.yaw))<1e-6);
  ok(profile.detail>2&&profile.detail<front.detail);
});

const ground=()=>site.y-.02;
const deck=streetDeck(site,ground);
const height=(x,z)=>deck(x,z)??ground();
const obstacles=[];
obstacles.nearby=streetObstacles(site,()=>[{x:7,z:130,radius:.12}]);
const walk=createWalker(height,obstacles,{swim:true,inertia:true});

test('same runner, camera-independent heading and walk grid from the lake to the crossroads',()=>{
  const pose={...sceneStart('#course-ville'),distance:0,elapsed:0};
  equal(sceneStart('#lac-ville').z,pose.z);
  for(let i=0;i<2300&&pose.z<pose.runTo;i++){
    const t=.6*Math.sin(i/120);
    pose.yaw=Math.PI+t;
    advanceWalker(walk,pose,{forward:Math.cos(t),right:Math.sin(t),run:true},1/60);
  }
  ok(Math.abs(pose.x)<.001&&pose.z>=site.z&&pose.z<site.z+.1);
  ok(pose.distance>156&&pose.elapsed<36);
  for(const hash of ['#avenue','#carrefour','#portrait-ville']){
    const {x,z}=sceneStart(hash);
    ok(deck(x,z)!==undefined);
    ok(!obstacles.nearby(x,z).some(o=>Math.hypot(o.x-x,o.z-z)<o.radius+.25));
  }
});

test('crossing at walking speed, collisions at a wall, parked car and planted tree',()=>{
  equal(height(0,site.z-94),site.y);
  equal(height(0,site.z+94),site.y);
  equal(height(6,site.z),site.y);
  equal(height(6,site.z-22),site.y+.15);
  for(const [z,yaw,x] of [[102,-Math.PI/2,8.75],[109,Math.PI/2,-2.85],[130,-Math.PI/2,6.63]]){
    const pose={x:0,z,yaw};
    for(let i=0;i<380;i++)walk(pose,{forward:1},1/60);
    ok(Math.abs(pose.x-x)<.13,`x=${pose.x} instead of ${x}`);
  }
});

test('GPU street pass measures the route through zooms without skipping a kerb after a slow draw',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const route=tourRoute('#mesure-ville'),phases=new Set();
  let last=-32.6,closest=0,preparing=true;
  const draw=gpuTour({walkHeight:height,obstacles,waiting:()=>preparing,draw(progress,look){
    equal(progress,1);
    equal(look.thirdPerson,true);
    ok(Math.abs(look.x)<1.e-6&&look.z>=last-.001&&look.z-last<1.01);
    last=look.z;
    closest=Math.max(closest,look.detail);
  }},route);
  equal(draw(0),undefined);
  preparing=false;
  for(let i=0;i<=route.duration*5;i++)phases.add(draw(i/5));
  equal(phases.size,3);
  ok(last>=site.z&&last<site.z+2&&closest>1.3);
});

test('two pedestrian tracks stay on the deck, clear furniture and never rewind their stride',async()=>{
  const {sidewalkPaths,sidewalkPose}=await import('../examples/descent/sidewalk.js');
  const obstacles=[{x:7.06,z:42,halfX:.2,halfZ:1.75}];
  const paths=sidewalkPaths({...site,collisions:obstacles,trees:[{x:8.1,z:57}]});
  equal(paths.length,2);
  const lens=sceneStart('#passants-ville');
  equal(lens.time,0);
  equal(deck(lens.x,lens.z),site.y+site.curbHeight);
  for(const [i,path] of paths.entries()){
    let last=sidewalkPose(path,i,0),turns=0;
    for(let frame=1;frame<=7200;frame++){
      const pose=sidewalkPose(path,i,frame/30);
      const delta=Math.hypot(pose.x-last.x,pose.z-last.z);
      ok(delta<.045&&Math.abs(pose.distance-last.distance-delta)<1e-7);
      ok(Math.cos(pose.yaw-last.yaw)>.99);
      if(!pose.speed&&last.speed)turns++;
      equal(deck(pose.x,pose.z),site.y+site.curbHeight);
      ok(pose.z-site.z>(i===0?44:57.75));
      last=pose;
    }
    ok(turns>=3);
  }
  equal(sidewalkPaths({...site,streets:[{...site.streets[0],sidewalk:1}]}).length,0);
});

test('pedestrian footprints work on angled streets away from the origin',async()=>{
  const {sidewalkPaths,sidewalkPose}=await import('../examples/descent/sidewalk.js');
  const diagonal={...site,x:-482,z:742,collisions:[],streets:[{from:[6,5],to:[-40,46],width:6,sidewalk:2}]};
  const resolve=streetDeck(diagonal,ground);
  for(const [i,path] of sidewalkPaths(diagonal).entries()){
    for(const seconds of [0,2,5,21,32,55,120,1250,9]){
      const {x,z}=sidewalkPose(path,i,seconds);
      equal(resolve(x,z),site.y+site.curbHeight);
    }
  }
});
