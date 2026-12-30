import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Quaternion} from 'three';
import {eyeHeight,orbitHeight,radius,route} from '../examples/descent/site.js';
import {landing} from '../examples/descent/software-walk.js';
import {resumeFlight} from '../examples/descent/software-flight.js';
import {createOrbit} from '../examples/descent/orbit.js';
import {worldFrame} from '../examples/descent/world.js';
import {lunarSky} from '../src/lunar-sky.js';

test('a roll in orbit keeps its bearing through touchdown and walking',()=>{
  const frame=worldFrame(),v=landing(frame,[0,0,1,0,1,0,-1,0,0]);
  const top=v.view(1400),ground=v.view(eyeHeight);
  equal(top.pitch,-Math.PI/2);
  equal(top.yaw,Math.PI/2);
  equal(ground.yaw,top.yaw);
  equal(ground.y,frame.height(0,0)+eyeHeight);
  for(let i=0;i<60;i++)v.walk({forward:1},1/60);
  const position=v.view(eyeHeight);
  ok(position.x>1.3&&Math.abs(position.z)<1e-6);
  ok(v.location().lon>0);
  equal(position.y,frame.height(position.x,position.z)+eyeHeight);
  ok(v.coasting);
  v.stop();
  equal(v.coasting,false);
  v.walk({},.1);
  deepEqual(v.view(eyeHeight),position);
});

test('the eye stays on the surface in deep water and turns independently of its location',()=>{
  const frame=worldFrame(0,180),v=landing(frame,frame.basis);
  const start=v.location();
  v.turn(.72,-.3);
  deepEqual(v.location(),start);
  const {y,yaw,pitch}=v.view(eyeHeight);
  ok(Math.abs(y-.38)<.00001);
  equal(yaw,.72);
  ok(pitch>0);
  for(let i=0;i<40;i++)v.walk({forward:1},.025);
  const {x,z}=v.view(eyeHeight);
  ok(z<0&&x>0);
});

test('relay handoff keeps the orbital roll and converts the eased descent through metres',()=>{
  const home=worldFrame(),site=worldFrame(37.4,-121.9),orbit=createOrbit(home);
  const original=createOrbit(home);
  original.focus(site);
  const roll=createOrbit(home);
  roll.pose.copy(original.pose).multiply(new Quaternion(0,Math.sin(.3),0,Math.cos(.3)));
  for(const progress of [0,.06,.11,.14,.4,.46,.54,.74,1]){
    const {zoom,visit}=resumeFlight(orbit,home,{progress,lat:site.lat,lon:site.lon,orbit:roll.pose.toArray()});
    const expected=progress<=.11?roll:original;
    ok(1-Math.abs(orbit.pose.dot(expected.pose))<1e-12);
    const height=orbitHeight*(eyeHeight/orbitHeight)**zoom;
    ok(Math.abs(height-route(progress).clearance)<1e-7);
    equal(!!visit,height<1600);
    equal(zoom===1,progress===1);
  }
});

test('a local walk resumes in the relay tangent frame with the same bearing and offset',()=>{
  const frame=worldFrame(-49,-20.5),orbit=createOrbit(worldFrame());
  const x=246.125,z=-803.375,yaw=.65,pitch=-.33;
  const {visit}=resumeFlight(orbit,frame,{progress:1,x,z,yaw,pitch});
  const view=visit.view(eyeHeight);
  equal(view.lat,frame.lat);
  equal(view.lon,frame.lon);
  equal(view.x,x);
  equal(view.z,z);
  equal(view.yaw,-yaw);
  ok(Math.abs(view.pitch-route(1).pitch-pitch)<1e-12);
  deepEqual(visit.location(),frame.location(x,radius-(x*x+z*z)/(4*radius),z));
  ok(visit.dirty);
  equal(visit.coasting,false);
  visit.walk({},.1);
  deepEqual(visit.view(eyeHeight),view);
});

test('a relay dive resumes at the same place on the local water surface',()=>{
  const home=worldFrame();
  const {visit}=resumeFlight(createOrbit(home),home,{progress:1,x:0,z:-61,yaw:-.55,pitch:-.12});
  const view=visit.view(eyeHeight);
  equal(view.z,-61);
  equal(view.yaw,.55);
  ok(Math.abs(view.y-.38)<1e-8);
});

test('the software telescope centres the Moon even at the zenith, without moving the observer',()=>{
  for(const [lat,lon,day,hour] of [[0,0,30,21],[-4,-89,89,5.9],[61,34,251,13.7]]){
    const frame=worldFrame(lat,lon),visit=landing(frame,frame.basis,{z:-61});
    const before=visit.location();
    const {moon}=lunarSky(day,hour,frame.basis);
    ok(visit.aimMoon(moon));
    const {pitch,yaw}=visit.view(eyeHeight);
    const along=Math.cos(pitch);
    ok(Math.abs(Math.sin(yaw)*along-moon[0])<1e-10);
    ok(Math.abs(Math.sin(pitch)-moon[1])<1e-10);
    ok(Math.abs(-Math.cos(yaw)*along-moon[2])<1e-10);
    deepEqual(visit.location(),before);
    equal(visit.aimMoon([0,-1,0]),false);
    equal(visit.view(eyeHeight).pitch,pitch);
  }
});
