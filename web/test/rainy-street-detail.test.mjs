import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {beamPower,beamTexture,projectLights} from '../examples/rainy-street/lighting.mjs';
import {Rain,bladePitch} from '../examples/rainy-street/beads.mjs';
import {traffic,duration} from '../examples/rainy-street/traffic.mjs';
import {pedestrians} from '../examples/rainy-street/pedestrians.js';

test('rainy street: dipped beam rises on the right, with a vertical-only reflection',()=>{
  ok(beamPower(0,-.04)>20*beamPower(0,.04));
  ok(beamPower(.145,.012)>3*beamPower(-.145,.012));
  const beam=beamTexture().image, reflected=beamTexture(true).image;
  const stride=beam.width*4;
  for(let y=0;y<beam.height;y++){
    const other=beam.height-1-y;
    deepEqual(beam.data.subarray(y*stride,(y+1)*stride),
      reflected.data.subarray(other*stride,(other+1)*stride));
  }
});

test('rainy street: wet-glass highlights follow both the camera and moving lamps',()=>{
  const camera=new PerspectiveCamera(46,16/9,.06,145);
  const lights=Array.from({length:12},()=>new Vector3());
  camera.position.y=1.2;
  camera.updateMatrixWorld();
  projectLights(lights,camera,traffic(0));
  const [left,right,bar]=lights;
  ok(left.x<bar.x && bar.x<right.x && bar.y<left.y);
  // Back-project the recorded highlights to the actual emitters. Positions
  // on the glass use Y down, while NDC uses Y up.
  for(const [index,x,y,z] of [[3,2.455,3.55,-13.407],[4,-1.63,5.81,-18.7],[11,4.67,2.96,-10.52]]){
    const l=lights[index];
    ok(l.z>0);
    const ray=new Vector3(2*l.x-1,1-2*l.y,0).unproject(camera).sub(camera.position);
    ok(ray.multiplyScalar(z/ray.z).add(camera.position).distanceTo(new Vector3(x,y,z))<1e-10);
  }
  const initialX=left.x, incoming=lights[5].clone();
  projectLights(lights,camera,traffic(1.335));
  equal(left.x,initialX);
  ok(lights[5].x<incoming.x && lights[5].z>incoming.z);
  camera.position.x=.4;
  camera.updateMatrixWorld();
  projectLights(lights,camera,traffic(2.72));
  ok(left.x<initialX);
  equal(lights[5].z,0);
  equal(lights[6].z,0);
  ok(lights[7].z>0);
});

test('rainy street: the blade collects water where it hits and drains it at rest',()=>{
  const rain=new Rain();
  rain.drops.length=0;
  // Suppress new arrivals to isolate a single stationary spherical cap.
  rain.impacts=-1e6;
  rain.nextRun=100;
  rain.bead(640,200,6);
  rain.wipe();
  const strip=Math.floor(Math.hypot(640-300,1250-200)/bladePitch);
  let pickedUp=false;
  while(rain.blade){
    rain.tick();
    const water=rain.ridge.reduce((a,b)=>a+b,rain.drained);
    ok(Math.abs(water+rain.drops.length*216-216)<1e-8);
    if(!pickedUp && !rain.drops.length){
      ok(rain.ridge[strip]>0 && rain.ridge[strip-1]>0);
      equal(rain.ridge[strip+1],0);
      pickedUp=true;
    }
  }
  ok(pickedUp);
  ok(rain.ridge.every(x=>x===0));
  ok(Math.abs(rain.drained-216)<1e-8);
});

test('rainy street: walkers keep a foot on the pavement and replay the same gait',()=>{
  const rig=pedestrians();
  const people=rig.root.children;
  const bodies=people.map(person=>person.children.find(child=>child.isSkinnedMesh));
  function pose(t){
    rig.update(t);
    rig.root.updateMatrixWorld(true);
    return bodies.map(body=>body.skeleton.bones.flatMap(b=>b.matrixWorld.toArray()));
  }
  const initial=pose(1.335);
  for(let i=0;i<=duration*60;i++){
    const joints=pose(i/60);
    ok(joints.every(values=>values.every(Number.isFinite)));
    for(const body of bodies){
      const feet=body.skeleton.bones.slice(3).filter((_,j)=>j%3===2);
      equal(feet.length,2);
      const bottom=feet.map(foot=>{
        const sole=z=>new Vector3(0,-.08,z).applyMatrix4(foot.matrixWorld).y;
        return Math.min(sole(-.078),sole(.192));
      });
      ok(Math.abs(Math.min(...bottom)-.13)<1e-7);
    }
  }
  deepEqual(pose(1.335),initial);
});
