import {test} from 'node:test';
import {deepEqual,ok} from 'node:assert/strict';
import {PerspectiveCamera,Vector3,WebGLRenderTarget} from 'three';
import {cloudScissor} from '../examples/descent/flight.js';
import {radius,fov,orbitHeight} from '../examples/descent/site.js';
import {cloudCeiling,cloudFloor} from '../examples/descent/weather.js';

test('orbit, cloud crossing and exit reuse one target without stale bounds',()=>{
  const camera=new PerspectiveCamera(fov,16/9),target=new WebGLRenderTarget(960,540);
  const scale={value:1};
  camera.rotation.x=-Math.PI/2;
  camera.position.y=orbitHeight;
  const box=cloudScissor(camera,target);
  ok(box.z*box.w>0 && box.z*box.w<.27*960*540);
  const tight=cloudScissor(camera,target,scale);
  ok(scale.value>.65&&scale.value<.69);
  ok(tight.w>530&&tight.w<540);
  camera.position.y=cloudFloor-500;
  deepEqual(cloudScissor(camera,target,scale).toArray(),[0,0,0,0]);
  deepEqual(scale.value,1);
  target.setSize(239,427);
  camera.aspect=239/427;
  camera.updateProjectionMatrix();
  camera.rotation.x=-.1;
  deepEqual(cloudScissor(camera,target,scale).toArray(),[0,0,239,427]);
  camera.position.y=cloudFloor+200;
  camera.rotation.x=-Math.PI/2;
  deepEqual(cloudScissor(camera,target,scale).toArray(),[0,0,239,427]);
  deepEqual(scale.value,1);
  target.dispose();
});

test('orbital magnification varies continuously across scissor texels and the full-frame handover',()=>{
  const camera=new PerspectiveCamera(fov,952/600),target=new WebGLRenderTarget(476,300);
  const scale={value:1};
  camera.rotation.x=-Math.PI/2;
  for(let altitude=7200000;altitude<=orbitHeight;altitude+=2000){
    const previous=scale.value;
    camera.position.y=altitude;
    cloudScissor(camera,target,scale);
    ok(scale.value<=previous && previous-scale.value<.0003);
    if(previous<1)ok(scale.value<previous);
  }
  ok(scale.value<.69);
  target.dispose();
});

test('every ray hitting orbital weather maps inside the cropped pass including its bilinear neighbours',()=>{
  const camera=new PerspectiveCamera(fov),target=new WebGLRenderTarget();
  const scale={value:1},eye=new Vector3(),ray=new Vector3();
  for(const [w,h] of [[315,179],[147,293]]){
    target.setSize(Math.ceil(w/2),Math.ceil(h/2));
    camera.aspect=w/h;
    camera.fov=camera.aspect>=.85?fov:360/Math.PI*Math.atan(Math.tan(fov*Math.PI/360)*.85/camera.aspect);
    camera.updateProjectionMatrix();
    for(const tilt of [-Math.PI/2,-1.47,-1.25,-.9]){
      camera.position.set(13270,orbitHeight,-35870);
      camera.rotation.set(tilt,.72,.24,'YXZ');
      const box=cloudScissor(camera,target,scale);
      if(tilt===-Math.PI/2)ok(scale.value<1);
      eye.copy(camera.position);
      eye.y+=radius;
      const gap=eye.lengthSq()-(radius+cloudCeiling)**2;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const u=(x+.5)/w,v=(y+.5)/h;
        ray.set(2*u-1,2*v-1,.5).unproject(camera).sub(camera.position).normalize();
        const b=eye.dot(ray);
        if(b>=0||b*b<gap)continue;
        const i=(.5+(u-.5)/scale.value)*target.width;
        const j=(.5+(v-.5)/scale.value)*target.height;
        if(scale.value<1)ok(i>1&&i<target.width-1&&j>1&&j<target.height-1);
        ok((box.x===0||i>=box.x+.5)&&(box.x+box.z===target.width||i<=box.x+box.z-.5));
        ok((box.y===0||j>=box.y+.5)&&(box.y+box.w===target.height||j<=box.y+box.w-.5));
      }
    }
  }
  target.dispose();
});

test('no discarded sample can reach the foreground shell, even in a displaced oblique view',()=>{
  const camera=new PerspectiveCamera(fov),target=new WebGLRenderTarget();
  const eye=new Vector3(),ray=new Vector3();
  for(const [w,h] of [[159,89],[67,131]]){
    target.setSize(w,h);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    for(const altitude of [2300,cloudFloor,cloudCeiling,200000,6200000,orbitHeight]){
      for(const tilt of [-Math.PI/2,-1.34,-.99,-.48,.24,1.32]){
        camera.position.set(13270,altitude,-35870);
        camera.rotation.set(tilt,.72,.24,'YXZ');
        const box=cloudScissor(camera,target);
        eye.copy(camera.position);
        eye.y+=radius;
        const distance=eye.length();
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          if(x>=box.x&&x<box.x+box.z&&y>=box.y&&y<box.y+box.w)continue;
          ray.set((2*x+1)/w-1,(2*y+1)/h-1,.5).unproject(camera).sub(camera.position).normalize();
          const b=eye.dot(ray);
          if(distance<radius+cloudFloor)ok(b<0);
          else ok(distance>radius+cloudCeiling && (b>0 || distance**2-b**2>(radius+cloudCeiling)**2));
        }
      }
    }
  }
  target.dispose();
});
