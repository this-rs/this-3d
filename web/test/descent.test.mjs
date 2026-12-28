import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {cloudFloor,duration,elevation,eyeHeight,fov,grid,orbitHeight,route,selectTerrain} from '../examples/descent/site.js';
import {createFooting} from '../examples/descent/footing.js';
import {summarize} from '../examples/descent/timing.js';
import {buildRings,selectRings} from '../presentation/planet-rings.js';

test('a reversible logarithmic approach starts and stops gently without penetrating the shore',()=>{
  const start=route(0),end=route(1);
  equal(start.clearance,orbitHeight);
  equal(end.clearance,eyeHeight);
  equal(start.approach,0);
  equal(end.approach,0);
  ok(Math.abs(end.pitch+Math.PI/30)<1e-12);
  for(const t of [-1,1.001,Infinity,NaN])throws(()=>route(t),RangeError);
  const base=elevation(0,0);
  let prev=start,previousY=base+start.clearance;
  for(let i=1;i<=22000;i++){
    const pose=route(i/22000);
    const y=pose.y;
    ok(y<=previousY);
    equal(pose.aboveGround,y-Math.max(0,elevation(0,pose.approach)));
    ok(pose.aboveGround>=eyeHeight-1e-9);
    ok(prev.clearance/pose.clearance<1.001);
    ok(Math.abs(prev.pitch-pose.pitch)<.0002);
    ok(Math.abs(prev.yaw-pose.yaw)<.0001);
    previousY=y;
    prev=pose;
  }
  ok((start.clearance-route(.00001).clearance)/start.clearance<1e-10);
  ok((route(.99999).clearance-end.clearance)/end.clearance<1e-10);
  deepEqual(route(0),start);
});

test('the 720p movie traverses adjacent levels and arrives within the centimetre grid',()=>{
  const focal=360/Math.tan(fov*Math.PI/360), frames=30*duration;
  let previous,seen=new Set();
  for(let i=0;i<frames;i++) {
    const t=i/(frames-1);
    const {level,spacing}=selectTerrain(route(t).clearance,focal);
    if(previous!==undefined)ok(previous===level || previous===level+1);
    previous=level;
    seen.add(level);
    if(i===frames-1)equal(spacing,1/32);
  }
  equal(seen.size,23);
});

test('the regional view retains two extra levels as the snowy slopes become resolvable',()=>{
  for(const focal of [350,600,1080]){
    const h=focal*256;
    const coarse=selectRings(grid.levels,grid.minStep,h,focal);
    const snow=selectTerrain(h,focal);
    equal(coarse.level-snow.level,2);
    ok(snow.spacing<=3*h/focal);
  }
});

test('low headlands stay above water across the approach without refining the ground or orbital views',()=>{
  // Compare the actual triangle planes, including the parent endpoint
  // and its blend, with the final walking mesh on both sides of the lake.
  const ground=createFooting(grid,buildRings({...grid,height:elevation}));
  const samples=[];
  for(let z=-220;z<=100;z+=4)for(let x=-340;x<=340;x+=4){
    const h=ground(x,z,{level:0,blend:1});
    if(Math.abs(h)>=.5&&Math.abs(h)<=16)samples.push([x,z,h]);
  }
  ok(samples.length>5000);
  for(const height of [360,540,720,1080]){
    const focal=height*.5/Math.tan(fov*Math.PI/360);
    const normal=c=>selectRings(grid.levels,grid.minStep,c,focal);
    for(const c of [eyeHeight,orbitHeight])deepEqual(selectTerrain(c,focal),normal(c));
    for(let i=49;i<=65;i++){
      const {clearance}=route(i/100),lod=selectTerrain(clearance,focal);
      ok(normal(clearance).level-lod.level<=4);
      // These two ridges used to switch between lake bed and dry land
      // several times on the way down, even at 1080p.
      ok(ground(-264,-136,lod)>0&&ground(-288,-80,lod)>0);
      let changed=0;
      for(const [x,z,h] of samples)if(ground(x,z,lod)*h<=0)changed++;
      ok(changed/samples.length<(height<540?.02:.002),
        `${height}p at ${i}%: ${changed} of ${samples.length} points changed side`);
    }
  }
});

test('cadence is calculated from elapsed frame times and retains slow frames in the tail',()=>{
  const intervals=[201,...Array(18).fill(10),119];
  deepEqual(summarize(intervals),{frames:20,fps:40,medianMS:10,p95MS:119,maxMS:201,over33_3MS:2});
  equal(intervals[0],201);
  equal(summarize([5,12,10]).medianMS,10);
  deepEqual(summarize([]),{frames:0,p95MS:null});
});

test('the flight holds one planetary column from orbit through the cloud floor in both directions',()=>{
  let last;
  for(let i=0;i<=532;i++){
    const pose=route(i/1000);
    equal(pose.yaw,0);
    equal(pose.pitch,-Math.PI/2);
    equal(pose.approach,0);
    if(last)ok(last.y>pose.y);
    last=pose;
  }
  ok(last.y<cloudFloor);
  for(const height of [0,670,1483,2250]){
    for(let i=450;i<=610;i++){
      const pose=route(i/1000,height);
      if(height+pose.clearance<cloudFloor)break;
      equal(pose.approach,0);
      equal(pose.pitch,-Math.PI/2);
    }
  }
  for(let i=532;i>=0;i--){
    const pose=route(i/1000);
    equal(pose.approach,0);
    equal(pose.pitch,-Math.PI/2);
    equal(pose.yaw,0);
  }
});
