import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createRenderScale,frameSize} from '../examples/descent/render-scale.js';
import {fieldOfView,fov} from '../examples/descent/site.js';
import {offsets} from '../examples/descent/rebuild.js';

test('isolated stalls, idle time and CPU-limited input cannot cut resolution',()=>{
  const scale=createRenderScale();
  for(const ms of [0,250,2500,2750])equal(scale.sample(ms,40),false);
  for(let i=0;i<60;i++)equal(scale.sample(3000+i*250,12,true),false);
  equal(scale.ratio,1);
});

test('sustained GPU load and recovery have separate thresholds, a floor and a cooldown',()=>{
  for(const timed of [true,false]){
    const scale=createRenderScale();
    let t=0;
    const step=busy=>scale.sample(t+=250,timed?(busy?24:9):undefined,busy);
    for(let i=0;i<2;i++)equal(step(true),false);
    equal(step(true),true);
    equal(scale.ratio,.90);
    for(let i=0;i<6;i++)equal(step(true),false);
    for(let i=0;i<45;i++)step(true);
    equal(scale.ratio,.72);
    // The frames are no longer gathered either, and are again at once
    // when there is time.
    equal(scale.gathers,false);
    for(let i=0;i<10;i++)step(false);
    equal(scale.ratio,.72);
    for(let i=0;i<150;i++)step(false);
    equal(scale.ratio,1);
    ok(scale.gathers);
  }
});

test('a GPU with time to spare draws more, as far as the screen shows it and no further',()=>{
  const settle=(scale,cost)=>{
    let t=0;
    for(let i=0;i<400;i++)scale.sample(t+=250,cost*scale.ratio**2);
    return scale.ratio;
  };
  const wide=()=>{
    const scale=createRenderScale();
    scale.most=frameSize(5120,1440,1).most;
    return scale;
  };
  equal(settle(wide(),20),.90);
  equal(settle(wide(),10),1.12);
  ok(settle(wide(),2)<=1.42&&settle(wide(),2)>=1.4);
  // On a plain screen of 1920 there is nothing more to show.
  const plain=createRenderScale();
  plain.most=frameSize(1920,1080,1).most;
  equal(settle(plain,2),1);
  // Without a timer nobody knows what more would cost.
  const blind=wide();
  for(let i=0;i<400;i++)blind.sample(250*i,undefined,false);
  equal(blind.ratio,1);
  // Taken to a smaller screen, it draws no more than that has.
  const moved=wide();
  settle(moved,2);
  moved.most=1;
  equal(moved.ratio,1);
});

test('a wide screen gets as many pixels as another, and is shown in full',()=>{
  const {width,height,shown}=frameSize(5120,1440,1);
  deepEqual(shown,{width:5120,height:1440});
  equal(height,764);
  ok(Math.abs(width*height/(1920*1080)-1)<.01);
  // Up to 16:9 and in portrait the frame is the one it was.
  for(const [w,h,density] of [[1920,1080,1],[2560,1440,1],[1728,1117,2],[390,844,3],[1280,720,1]]){
    const ratio=Math.min(density,1920/Math.max(w,h),1080/Math.min(w,h)),frame=frameSize(w,h,density);
    deepEqual([frame.width,frame.height],[Math.round(w*ratio),Math.round(h*ratio)]);
    ok(frame.shown.width>=frame.width&&frame.shown.width<=5120);
  }
  // Never more than the screen has.
  const fine=frameSize(5120,1440,1,2.24);
  deepEqual([fine.width,fine.height],[5120,1440]);
});

test('the field of view is the usual one up to 21:9 and ends at 105 degrees across',()=>{
  for(const aspect of [.85,1,16/9,21/9,2.5])ok(Math.abs(fieldOfView(aspect)-fov)<1e-9);
  const across=aspect=>360/Math.PI*Math.atan(aspect*Math.tan(fieldOfView(aspect)*Math.PI/360));
  ok(Math.abs(across(32/9)-105)<1e-9&&Math.abs(across(48/9)-105)<1e-9);
  ok(Math.abs(across(.5)-across(.7))<1e-9);
});

test('the frames that are gathered fall evenly within a pixel',()=>{
  equal(offsets.length,16);
  for(const n of [4,16])for(const axis of [0,1]){
    const all=offsets.slice(0,n).map(o=>o[axis]);
    ok(all.every(v=>v>-.5&&v<.5));
    ok(Math.abs(all.reduce((a,b)=>a+b)/n)<.13);
  }
  // No quarter of the pixel is left out by any ten that follow.
  for(let start=0;start<16;start++){
    const seen=new Set();
    for(let i=0;i<10;i++){const [x,y]=offsets[(start+i)%16];seen.add((x>0)+2*(y>0));}
    equal(seen.size,4);
  }
});
