import test from 'node:test';
import {ok, equal, deepEqual, match, doesNotMatch} from 'node:assert/strict';
import {validateCinematic} from '../src/cinematic.js';
import {duration, document3d, fleet, traffic} from '../examples/rainy-street/traffic.mjs';
import {Rain,dropCapacity} from '../examples/rainy-street/beads.mjs';
import {optics,infinityRadius,focusAfterSweep} from '../examples/rainy-street/optics.mjs';
import {buildStreet} from '../examples/rainy-street/offline.mjs';

test('rainy street: timeline is valid and car footprints never intersect',()=>{
  validateCinematic(document3d);
  const half=fleet.map(({yaw})=>Math.abs(yaw)===90?[2.25,.94]:[.94,2.25]);
  for(let f=0;f<=duration*60;f++){
    const pose=traffic(f/60);
    equal(pose.length,8);
    deepEqual(pose[0].position,[fleet[0].x,0,fleet[0].z]);
    for(let i=1;i<pose.length;i++){
      const [x,,z]=pose[i].position;
      for(let j=0;j<i;j++){
        const [u,,v]=pose[j].position;
        ok(Math.abs(u-x)>half[i][0]+half[j][0] || Math.abs(v-z)>half[i][1]+half[j][1],
          'vehicles '+i+' and '+j+' at frame '+f);
      }
    }
  }
  for(const [i,t] of [[1,2.72],[2,6.43]])
    ok(Math.abs(traffic(t)[i].position[2])<1e-8);
  deepEqual(traffic(2.5),traffic(2.5));
});

test('rainy street: pinned drops combine without a change of volume',()=>{
  const rain=new Rain();
  rain.drops.length=0;
  rain.bead(64,57,4);
  rain.bead(65,59,5);
  rain.contacts();
  equal(rain.drops.length,1);
  ok(Math.abs(rain.drops[0].r**3-(4**3+5**3))<1e-9);
});

test('rainy street: fixed-step rain, blade sweep, and replenishment',()=>{
  function sample(hz){
    const rain=new Rain(903);
    const initial=new Set(rain.drops.map(d=>d.seed));
    rain.wipe();
    for(let i=0;i<1.25*hz;i++)rain.step(1/hz);
    const remaining=rain.drops.filter(d=>initial.has(d.seed)).length;
    ok(remaining<initial.size*.05);
    equal(rain.blade,0);
    const cleared=rain.drops.length;
    for(let i=0;i<4*hz;i++)rain.step(1/hz);
    ok(rain.drops.length>cleared*4);
    ok(rain.drops.length<dropCapacity);
    return rain.drops.map(({x,y,r,vy})=>[x,y,r,vy]);
  }
  deepEqual(sample(24),sample(60));
});

test('rainy street: offline build needs no video or remote scripts',()=>{
  const html=buildStreet();
  doesNotMatch(html,/<script[^>]+(?:src=|type="importmap")|<video[^>]+src=/i);
  match(html,/<canvas /);
  equal((html.match(/<img src="data:image\/jpeg;base64,/g)??[]).length,2);
  doesNotMatch(html,/<img src="[^"]+\.jpg"/);
  match(buildStreet({stills:true}),/<body data-stills>/);
  doesNotMatch(buildStreet({capture:true}),/<img src=/);
  const single=buildStreet({gallery:true});
  match(single,/<video[^>]+src="carrefour.mp4"/);
  doesNotMatch(single,/<video[^>]+src="trottoir.mp4"/);
  const dual=buildStreet({dual:true});
  match(dual,/<video[^>]+src="carrefour.mp4"/);
  match(dual,/<video[^>]+src="trottoir.mp4"/);
});


test('rainy street: defocus follows lens conjugates at different distances',()=>{
  const focal=optics.width*9/32/Math.tan(optics.vertical*Math.PI/360);
  const imagePlane=d=>1/(1/focal-1/d);
  for(const focus of [.9,1.45,6.4,8]){
    for(const z of [.85,1.2,focus,5.6,100]){
      const radius=infinityRadius(focus)*Math.abs(1-focus/z);
      const fromLens=.5*focal/optics.aperture*Math.abs(1-imagePlane(focus)/imagePlane(z))/optics.width;
      ok(Math.abs(radius-fromLens)<1e-12);
      if(z===focus)equal(radius,0);
    }
  }
});

test('rainy street: after wiping, focus moves out to the road and returns',()=>{
  const at=t=>Math.round(focusAfterSweep(t)*100);
  equal(at(0),145);
  equal(at(1.63),640);
  equal(at(5.2),145);
  for(let i=1;i<=360;i++){
    const t=i/60;
    const change=at(t)-at(t-1/60);
    ok(t<2?change>=0:change<=0);
  }
});

test('rainy street: GPU instance capacity covers the whole clip with and without a sweep',()=>{
  for(const wipe of [false,true]){
    const rain=new Rain(903);
    let peak=0,after=0;
    for(let i=0;i<duration*60;i++){
      if(wipe&&i===187)rain.wipe();
      rain.step(1/60);
      peak=Math.max(peak,rain.drops.length+rain.films.length);
      if(i===261)after=rain.drops.length;
    }
    ok(peak<dropCapacity && peak>8000);
    if(wipe)ok(after<peak*.14);
    else ok(after>peak*.7);
  }
});

test('rainy street: trails follow moving beads, expire, and clear with the blade',()=>{
  const rain=new Rain(903);
  rain.drops.length=0;
  rain.bead(640,128,11,220);
  rain.tick();
  equal(rain.films.length,1);
  const mark=rain.films[0];
  equal(mark.x,640);
  equal(mark.y,128);
  ok(rain.drops[0].y>mark.y);
  rain.wipe();
  rain.step(.5);
  ok(!rain.films.includes(mark));

  const rest=new Rain(903);
  rest.bead(640,128,11,220);
  rest.tick();
  const first=new Set(rest.films);
  ok(first.size>0);
  rest.step(1.25);
  ok(!rest.films.some(f=>first.has(f)));
});

test('rainy street: optical trails are identical on replay across frame rates',()=>{
  function sample(hz){
    const rain=new Rain(903);
    for(let i=0;i<2.5*hz;i++)rain.step(1/hz);
    ok(rain.films.length>0);
    return rain.films;
  }
  deepEqual(sample(24),sample(60));
});
