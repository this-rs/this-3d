import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createFootLoads} from '../examples/descent/foot-loads.js';
import {createLake} from '../examples/descent/wake-surface.js';
import {createRunoff} from '../examples/descent/runoff.js';
import {createSwimmer} from '../examples/descent/swimmer.js';

function setup(t,{mass=73,groundAt=()=>1}={}){
  const avatar=createAvatar({height:groundAt,light:{uniforms:{}}}),loads=[];
  const footLoads=createFootLoads({groundAt,mass,onLoad:e=>loads.push(e)});
  const wake=createSurfaceWake({size:64,span:6}),lake=createLake(wake);
  const runoff=createRunoff({groundAt,surfaceAt:lake.height,onImpact:wake.impact});
  const simulate=createSwimmer({groundAt,avatar,footLoads,wake,lake,runoff,
    upload:()=>{},close:()=>false,viewportHeight:()=>720});
  t.after(()=>{avatar.dispose();runoff.dispose();});
  return {avatar,loads,simulate,footLoads};
}

test('a standing pose loads the visible sole positions exactly once, including first person',t=>{
  const {avatar,loads,simulate}=setup(t,{mass:82});
  avatar.mesh.visible=false;
  const heading=.7;
  simulate({heading,landed:false});
  equal(loads.length,0);
  simulate({heading});
  equal(loads.length,2);
  for(const sample of loads){
    const {side,x,z,yaw,force,standing}=sample;
    const {ball}=avatar.soles.find(s=>s.side===side);
    ok(standing);
    ok(Math.abs(force-82*9.81/2)<1e-8);
    ok(Math.hypot(x+.113*Math.sin(yaw)-ball.x,z+.113*Math.cos(yaw)-ball.z)<1e-8);
    ok(side*(x*Math.cos(heading)-z*Math.sin(heading))>0);
  }
  for(const elapsed of [0,.1,.4,4,50])simulate({heading,elapsed});
  equal(loads.length,2);
});

for(const [speed,stride] of [[1.75,1.47],[4.6,2.88]]){
  test(`at ${speed} m/s each heel rolls over a stationary footprint even at 5 Hz`,t=>{
    function travel(hz){
      const {avatar,loads,simulate}=setup(t);
      avatar.mesh.visible=hz===60;
      for(let i=0;i<=hz*3;i++){
        const elapsed=i/hz,distance=speed*elapsed;
        simulate({elapsed,distance,z:-distance,moving:true,pace:speed});
      }
      return loads;
    }
    const a=travel(60),b=travel(5);
    equal(a.length,b.length);
    for(let i=0;i<a.length;i++){
      for(const key of ['side','step','force','roll','impulse','x','z','yaw'])
        ok(Math.abs(a[i][key]-b[i][key])<1e-7,key);
    }
    const steps=Array.from(Map.groupBy(a,e=>e.step).values()).filter(group=>group.length===3);
    ok(steps.length>=6);
    let previous;
    for(const [heel,mid,toe] of steps){
      if(previous){
        equal(heel.side,-previous.side);
        ok(Math.abs(previous.z-heel.z-stride/2)<1e-5);
      }
      previous=heel;
      ok(heel.roll<.34&&mid.roll>.34&&mid.roll<.66&&toe.roll>.66);
      ok(Math.hypot(heel.x-toe.x,heel.z-toe.z)<1e-5);
      const expected=73*9.81*stride/(2*speed);
      ok(Math.abs(heel.impulse+mid.impulse+toe.impulse-expected)<.02*expected);
      if(speed>4)ok(mid.force>2*73*9.81);
      else ok(mid.force<heel.force&&mid.force<toe.force);
    }
  });
}

test('no footprints while swimming or between the endpoints of a teleport',t=>{
  const {simulate,loads}=setup(t,{groundAt:(x,z)=>z<-6?-4:1});
  simulate({});
  loads.length=0;
  simulate({elapsed:.15,z:-2,distance:0});
  equal(loads.length,0);
  simulate({elapsed:.2,z:-9,distance:0,wetsuit:true});
  for(let i=1;i<=30;i++)simulate({elapsed:.2+i/60,z:-9-i/60,distance:i/60,moving:true,pace:1,wetsuit:true});
  equal(loads.length,0);
});

test('the supported weight includes retained water and excludes buoyancy and raised feet',t=>{
  const {avatar,loads,footLoads}=setup(t);
  const pose={x:0,z:0,base:1,speed:0,yaw:0,distance:0,swim:0,grounded:true,support:.45,elapsed:0};
  avatar.update(pose);
  avatar.soles[0].heel.y+=.1;
  avatar.soles[0].ball.y+=.1;
  footLoads.update(pose,avatar.soles,2);
  equal(loads.length,1);
  ok(Math.abs(loads[0].force-75*9.81*.45)<1e-7);
});

test('a traverse opens the downhill arm and loads the bed normal, independently of heading',t=>{
  for(const grade of [-.72,.72]){
    const {avatar,simulate,loads}=setup(t,{groundAt:x=>1+grade*x});
    for(const heading of [0,.8,Math.PI/2]){
      loads.length=0;
      simulate({heading,elapsed:heading,z:heading*4});
      equal(loads.length,2);
      const normal=73*9.81/Math.hypot(1,grade);
      for(const sample of loads)ok(Math.abs(sample.force-normal/2)<1e-7);
      if(!heading){
        const [left,right]=avatar.points;
        ok(grade>0?-left.x>right.x+.1:right.x>-left.x+.1);
      }
    }
  }
});

test('the loaded knee yields and the elbow bends without moving the bearing point',t=>{
  const {avatar}=setup(t);
  function run(support){
    avatar.reset();
    for(let i=0;i<=7;i++){
      const speed=4.6,elapsed=i/60,distance=speed*elapsed;
      avatar.update({x:0,z:-distance,yaw:0,base:1,speed,elapsed,distance,swim:0,grounded:true,support});
    }
    const {heel,ball}=avatar.soles[1];
    ok(Math.abs(heel.y-1)<1e-7&&Math.abs(ball.y-1)<1e-7);
    return {hip:avatar.points[8].y,hand:avatar.points[0].z,x:heel.x,z:heel.z};
  }
  const full=run(1),light=run(.25);
  ok(light.hip-full.hip>.008&&light.hip-full.hip<.02);
  ok(light.hand-full.hand>.02);
  ok(Math.hypot(light.x-full.x,light.z-full.z)<1e-7);
});

test('before push-off, buoyancy and roll cannot dislodge a loaded sole or drag its print',t=>{
  const {avatar,footLoads,loads}=setup(t,{groundAt:()=>-1.19});
  const bearings=new Map();
  for(let i=0;i<120;i++){
    const elapsed=i/60,distance=.9*elapsed;
    const pose={x:0,z:-distance,yaw:0,speed:.9,elapsed,distance,depth:1.19,base:-1.19,
      grounded:true,swimming:false,support:.3,swim:.45,pitch:.07,roll:.05,wetsuit:true};
    avatar.update(pose);
    footLoads.update(pose,avatar.soles);
    for(const sole of avatar.soles){
      if(sole.progress>=1){bearings.delete(sole.side);continue;}
      ok(sole.fixed);
      ok(Math.abs(Math.min(sole.heel.y,sole.ball.y)-pose.base)<1e-7);
      const last=bearings.get(sole.side);
      if(last)ok(Math.hypot(sole.printX-last.x,sole.printZ-last.z)<1e-7);
      bearings.set(sole.side,{x:sole.printX,z:sole.printZ});
    }
  }
  const complete=Array.from(Map.groupBy(loads,e=>e.step).values()).filter(group=>group.length===3);
  ok(complete.length>=3);
  for(const [heel,,toe] of complete)ok(Math.hypot(heel.x-toe.x,heel.z-toe.z)<1e-7);
});

test('tangential impulse follows motion across the boot, not yaw, and ignores camera seeks',t=>{
  const {simulate,loads}=setup(t);
  for(let i=0;i<=90;i++){
    const elapsed=i/60,distance=1.75*elapsed;
    simulate({heading:0,elapsed,distance,x:-distance,pace:1.75,moving:true});
  }
  ok(loads.some(l=>l.vx< -1.7));
  ok(loads.every(l=>l.vx<=0&&l.speed<=1.750001&&l.vz===0));
  simulate({heading:0,elapsed:1.52,distance:2.66,x:23,pace:1.75,moving:true});
  ok(loads.every(l=>l.x<1));
});
