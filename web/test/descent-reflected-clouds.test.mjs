import test from 'node:test';
import {equal,ok,throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as THREE from 'three';
import {createSkyPlanner} from '../examples/descent/reflected-clouds.js';
import {atmosphere,cloudSpeed} from '../examples/descent/weather.js';
import {radius} from '../examples/descent/site.js';
import {skyFragment} from '../examples/descent/shaders.js';

const module=new WebAssembly.Module(await readFile(new URL('../build/sky.wasm',import.meta.url)));
function eye(heading,pitch){
  const camera=new THREE.PerspectiveCamera(2*Math.atan(540*2*Math.PI/6720)*180/Math.PI,16/9,.1,1e6);
  camera.position.set(3,-2,-7);
  camera.rotation.set(pitch,-heading,0,'YXZ');
  camera.updateMatrixWorld();
  return camera;
}

test('the kernel reads the axes of a three.js camera',()=>{
  const sky=createSkyPlanner(module);
  for(const [heading,pitch] of [[0,.2],[1.2,.4],[3.1,-.1],[-2.7,.3]]){
    const camera=eye(heading,pitch);
    sky.invalidate();
    const count=sky.plan(camera,100,1080);
    ok(count>0&&count===sky.visible);
    const seen=new Set();
    for(let n=0;n<count;n++)seen.add(sky.list[3*n+1]*105+sky.list[3*n+2]);
    // Directions under real pixels, from the unprojection of three.js.
    for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++){
      const ray=new THREE.Vector3(i/4,j/4,.5).unproject(camera).sub(camera.position);
      const elevation=Math.atan2(ray.y,Math.hypot(ray.x,ray.z));
      if(elevation<0)continue;
      const azimuth=(Math.atan2(ray.x,-ray.z)+2*Math.PI)%(2*Math.PI),size=2*Math.PI/105;
      ok(seen.has(Math.floor(elevation/size)*105+Math.floor(azimuth/size)),[heading,i,j].join());
    }
    equal(sky.plan(camera,100,1080),0);
  }
});

test('each view owns its atlas',()=>{
  const a=createSkyPlanner(module),b=createSkyPlanner(module),camera=eye(.4,.2);
  const count=a.plan(camera,0,1080);
  equal(b.plan(camera,0,1080),count);
  equal(a.plan(camera,0,1080),0);
});

test('no parcel of the closed-form atmosphere outruns the speed given to the kernel',()=>{
  const air=atmosphere(),basis=new THREE.Matrix3(),p=new THREE.Vector3(),q=new THREE.Vector3();
  const {transport,mixing,shear}=air.uniforms;
  let worst=0;
  for(let t=0;t<40000;t+=37.3)for(const [x,y,z] of [[0,1,0],[1,0,0],[0,0,1],[.6,.48,.64]]){
    const h=.5;
    air.update(t,basis);
    p.set(x,y,z).applyMatrix3(transport.value).multiplyScalar(radius);
    const m=mixing.value.clone(),s=shear.value.clone();
    air.update(t+h,basis);
    q.set(x,y,z).applyMatrix3(transport.value).multiplyScalar(radius);
    worst=Math.max(worst,(q.distanceTo(p)+1.58*mixing.value.distanceTo(m)+1.44*shear.value.distanceTo(s))/h);
  }
  ok(worst<=cloudSpeed,worst+' m/s');
  ok(worst>.6*cloudSpeed,'the bound is needlessly loose: '+worst+' m/s');
});

test('an unknown module is refused and the sky keeps its direct path',()=>{
  throws(()=>createSkyPlanner(new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0]))),/Unsupported/);
  ok(/#elif defined\(RESIDENT_CLOUDS\)[^#]*#else\s+vec4 clouds=cloudLayer\(ray,60000000\.\);/.test(skyFragment));
});
