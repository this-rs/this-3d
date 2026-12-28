import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {invertedWheel,wheelTravel,stepPan,stepZoom} from '../examples/descent/zoom.js';
import {flightClearance} from '../examples/descent/site.js';

const tolerance=.5/2200;
const ready={waiting(){return false;}};

test('Mac wheel default covers Chromium and Safari, with an explicit override on any desktop',()=>{
  const safari={platform:'MacIntel'},chrome={userAgentData:{platform:'macOS'}};
  for(const mac of [chrome,safari,{userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'}]){
    equal(invertedWheel(mac),true);
    equal(invertedWheel(mac,'false'),false);
  }
  for(const platform of ['Win32','Linux x86_64','iPhone']){
    equal(invertedWheel({platform}),false);
    equal(invertedWheel({platform},'true'),true);
  }
  for(const inverted of [false,true]){
    const expected=inverted?-.05:.05;
    equal(wheelTravel({deltaMode:0,deltaY:275},550,inverted),expected);
    equal(wheelTravel({deltaMode:1,deltaY:275/16},550,inverted),expected);
    equal(wheelTravel({deltaMode:2,deltaY:-.5},550,inverted),-expected);
  }
});

test('the pan eases on presented frames and lands exactly without drifting across a zoom or stall',()=>{
  const target=Object.freeze({x:360,z:480});
  for(const hz of [60,90,120,144]){
    let eye=stepPan(undefined,target,1000,1000,800);
    equal(Math.hypot(eye.x,eye.z),150);
    let frame=0;
    while(eye!==target){
      const next=stepPan(eye,target,1000/hz,500,800);
      ok(next.x>eye.x&&next.x<=target.x&&next.z>eye.z&&next.z<=target.z);
      ok(Math.hypot(next.x-eye.x,next.z-eye.z)<=75.01);
      eye=next;
      ok(++frame<hz*.35);
    }
    equal(stepPan(eye,target,1000/hz,900,450),target);
    const reversed=stepPan(eye,{x:-20,z:0},1000/hz,500,800);
    ok(reversed.x<eye.x&&reversed.z<eye.z);
  }
});

test('a zoom only consumes the portion ready to draw, even across a long GPU stall',()=>{
  const zoom={time:0,target:.88};
  let progress=.5;
  const view={waiting(next,goal){
    equal(goal,zoom.target);
    return next>.51;
  }};
  for(let i=1;i<=16;i++){
    const advanced=stepZoom(view,zoom,progress,i*1000/60,zoom.target,tolerance);
    if(i===1)progress=advanced;
    else equal(advanced,undefined);
  }
  equal(progress,.508);
  const resumed=stepZoom(ready,zoom,progress,1450,zoom.target,tolerance);
  ok(resumed>progress&&resumed<=.516);
  ok(flightClearance(progress)/flightClearance(resumed)<1.155);
});

test('a reversal is immediate and a new site can only advance to the orbital handoff',()=>{
  const zoom={time:0,target:.85};
  let progress=.03;
  for(let i=1;i<=40;i++)progress=stepZoom(ready,zoom,progress,i*1000/60,.11,tolerance);
  equal(progress,.11);
  equal(zoom.target,.85);
  progress=stepZoom(ready,zoom,progress,1200,zoom.target,tolerance);
  ok(progress>.11&&progress<.119);
  zoom.target=.07;
  ok(stepZoom(ready,zoom,progress,1216,zoom.target,tolerance)<progress);
});

test('fast wheel travel bounds magnification per frame, slow gestures keep exponential easing',()=>{
  const zoom={time:5};
  const small=stepZoom(ready,zoom,.41,15,.42,tolerance);
  ok(Math.abs(small-(.42-.01*Math.exp(-10/48)))<1e-14);
  for(const hz of [60,90,120,144])for(const goal of [0,1]){
    let progress=1-goal,frame=0;
    zoom.time=0;
    while(progress!==goal){
      const next=stepZoom(ready,zoom,progress,++frame*1000/hz,goal,tolerance);
      const ratio=flightClearance(next)/flightClearance(progress);
      ok(Math.max(ratio,1/ratio)<1.155);
      ok(Math.abs(goal-next)<Math.abs(goal-progress));
      progress=next;
      ok(frame<3*hz);
    }
    ok(frame/hz>2&&frame/hz<2.4);
  }
});
