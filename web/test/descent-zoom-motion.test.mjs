import {test} from 'node:test';
import {equal,notEqual,ok} from 'node:assert/strict';
import {Matrix3} from 'three';
import {stepZoom} from '../examples/descent/zoom.js';
import {surfaceClock,weatherClock} from '../examples/descent/weather-clock.js';
import {atmosphere} from '../examples/descent/weather.js';
import {createLake} from '../examples/descent/wake-surface.js';
import {flightPreparation} from '../examples/descent/flight-preparation.js';
import {flightClearance} from '../examples/descent/site.js';

const ready={waiting(){return false;}};
const tolerance=.5/2200;
const lake=()=>createLake({sample:()=>({wave:0,slopeX:0,slopeZ:0})});

test('zoom, reversal, gaps and changing wheel targets preserve cloud and wave motion',()=>{
  const air=atmosphere(),basis=new Matrix3(),water=lake();
  const wind=surfaceClock(),weather=weatherClock(0);
  weather.setRate(30,0);
  wind.advance(0,true);
  air.update(0,basis);
  let progress=.43,last=0;
  for(const now of [16,32,55,219,264,1620,1636,1652]){
    const goal=now<=264?.64:.1;
    const next=stepZoom(ready,{time:last},progress,now,goal,tolerance);
    ok(now<=264?next>progress:next<progress);
    const previous=air.uniforms.transport.value.clone();
    air.update(weather.at(now),basis);
    equal(air.uniforms.transport.value.equals(previous),false);
    const before=water.height(3,-81);
    wind.advance(now,weather.running);
    water.time=wind.time;
    notEqual(water.height(3,-81),before);
    ok(Math.abs(wind.time-now/1000)<1e-12);
    equal(weather.at(now),30*now/1000);
    progress=next;
    last=now;
  }
});

test('frozen flight still zooms and resuming it never charges the frozen interval',()=>{
  const wind=surfaceClock(),weather=weatherClock(50);
  wind.advance(50,true);
  wind.advance(1050,true);
  weather.setRate(0,1050);
  const zoom={time:1050};
  let progress=.1;
  for(const now of [1100,1200,1800,9200]){
    const next=stepZoom(ready,zoom,progress,now,.55,tolerance);
    ok(next>progress);
    progress=next;
    wind.advance(now,weather.running);
    equal(wind.time,1);
    equal(weather.at(now),1);
  }
  weather.setRate(1,9300);
  for(const now of [9300,9299,9550])wind.advance(now,weather.running);
  equal(wind.time,1.25);
  equal(weather.at(9550),1.25);
});

test('lake playback and manual takeover retain the surface phase without capping flight time',()=>{
  const wind=surfaceClock();
  const slow=dt=>Math.min(.1,dt*.25);
  wind.seek(13.68);
  wind.advance(1500,true,slow);
  equal(wind.time,13.68);
  wind.seek(20,1700);
  wind.advance(1800,true,slow);
  equal(wind.time,20.025);
  wind.advance(3800,true,slow);
  ok(Math.abs(wind.time-20.125)<1e-12);
  wind.advance(5800,true);
  ok(Math.abs(wind.time-22.125)<1e-12);
});

test('a zoom can redraw the previous altitude during preparation but waits for a first-use fence',()=>{
  const gl={TIMEOUT_EXPIRED:1,ALREADY_SIGNALED:2,isContextLost:()=>false,
    fenceSync:()=>({}),clientWaitSync:()=>gl.status,deleteSync(){},flush(){}};
  let tick;
  const prep=flightPreparation(gl,[{before:flightClearance(.505),run(){}}],
    {request(fn){tick=fn;return 1;},cancel(){tick=undefined;}});
  const zoom={time:0},view={waiting(next,goal){
    equal(goal,.9);
    return prep.waiting(flightClearance(next),flightClearance(goal));
  }};
  const step=now=>stepZoom(view,zoom,.5,now,.9,tolerance,{},true);
  gl.status=gl.TIMEOUT_EXPIRED;
  prep.firstDraw();
  equal(step(20),undefined);
  gl.status=gl.ALREADY_SIGNALED;
  equal(step(40),.5);
  tick();
  gl.status=gl.TIMEOUT_EXPIRED;
  equal(step(80),.5);
  tick();
  gl.status=gl.ALREADY_SIGNALED;
  tick();
  equal(step(100),.508);
  prep.stop();
});
