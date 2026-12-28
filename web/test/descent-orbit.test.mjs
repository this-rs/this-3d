import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {PerspectiveCamera,Quaternion,Vector3} from 'three';
import {createOrbit} from '../examples/descent/orbit.js';
import {pickLocation,worldFrame} from '../examples/descent/world.js';
import {radius,orbitHeight,fov} from '../examples/descent/site.js';

function setup(aspect=16/9,frame=worldFrame()){
  const camera=new PerspectiveCamera(fov,aspect,1,4*radius);
  if(aspect<.85)camera.fov=360/Math.PI*Math.atan(Math.tan(fov*Math.PI/360)*.85/aspect);
  camera.updateProjectionMatrix();
  camera.position.y=orbitHeight+Math.max(0,frame.height(0,0));
  camera.rotation.x=-Math.PI*.5;
  camera.updateMatrixWorld();
  const orbit=createOrbit(frame);
  orbit.project(camera);
  // Independent ray cast from the physical rotated camera.
  function pick(x,y){
    const ray=new Vector3(x,y,.5).unproject(camera).sub(camera.position).normalize();
    const eye=camera.position.clone();
    eye.y+=radius;
    eye.applyQuaternion(orbit.pose);
    eye.y-=radius;
    return pickLocation(frame,eye,ray.applyQuaternion(orbit.pose));
  }
  return {orbit,pick,camera};
}

test('zoom and aspect changes during a drag never impart rotation or release momentum',()=>{
  const {orbit,camera}=setup();
  orbit.press(.25,.2,0);
  const initial=orbit.pose.clone();
  camera.position.y*=.63;
  orbit.project(camera);
  orbit.move(.25,.2,20);
  camera.aspect=9/16;
  camera.updateProjectionMatrix();
  orbit.project(camera);
  orbit.move(.25,.2,40);
  orbit.release(40);
  orbit.tick(250);
  ok(initial.equals(orbit.pose));
  equal(orbit.active,false);
});

test('perspective drag keeps its geographic anchor under the pointer across the limb and poles',()=>{
  for(const aspect of [16/9,.47])for(const frame of [worldFrame(),worldFrame(75,179),worldFrame(-90,0)]){
    const {orbit,pick}=setup(aspect,frame);
    const start=pick(.16,-.21);
    orbit.press(.16,-.21,100);
    for(const [x,y,t] of [[.28,.08,120],[.8,.8,140],[-.2,.17,160],[0,0,180]]){
      orbit.move(x,y,t);
      const current=pick(x,y);
      if(x===.8)equal(current,null);
      else {
        ok(Math.abs(current.lat-start.lat)<1e-6);
        ok(Math.abs(current.lon-start.lon)<1e-6);
      }
    }
  }
});

test('release momentum integrates to the same pose across refresh rates and long frames',()=>{
  function coast(hz){
    const {orbit}=setup();
    orbit.press(0,0,0);
    orbit.move(.12,.14,40);
    orbit.release(40);
    ok(orbit.active);
    const initial=orbit.pose.clone();
    for(let i=1;i<=5*hz;i++)orbit.tick(40+1000*i/hz);
    equal(orbit.active,false);
    ok(initial.angleTo(orbit.pose)>.2);
    ok(Math.abs(orbit.pose.length()-1)<1e-12);
    return orbit.pose;
  }
  const reference=coast(1);
  for(const hz of [24,30,60,120,144])ok(reference.angleTo(coast(hz))<1e-7);
});

test('grabbing, holding and recentering each cancel inertia without changing the landing frame',()=>{
  const frame=worldFrame(30,20),{orbit,pick}=setup(1,frame);
  orbit.press(0,0,0);
  orbit.move(.2,0,20);
  orbit.release(20);
  orbit.tick(80);
  orbit.press(0,0,80);
  const frozen=orbit.pose.clone();
  orbit.tick(900);
  ok(frozen.equals(orbit.pose));
  orbit.move(-.15,.22,920);
  orbit.release(1120);
  equal(orbit.active,false);
  for(const [lat,lon] of [[-30,-160],[90,0],[0,180],[0,-90]]){
    orbit.focus(worldFrame(lat,lon));
    const point=pick(0,0);
    ok(Math.abs(point.lat-lat)<1e-7);
    if(lat!==90)ok(Math.abs(Math.sin((point.lon-lon)*Math.PI/360))<1e-8);
  }
  orbit.focus();
  ok(orbit.pose.equals(new Quaternion()));
  orbit.turn(.1,.2);
  const center=pick(0,0);
  ok(center.lon>frame.lon&&center.lat>frame.lat);
});
