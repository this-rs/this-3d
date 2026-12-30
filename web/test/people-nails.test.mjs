import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Vector3} from 'three';
import {fingerActors} from './people-fingers.metrics.mjs';
import {toolMass} from '../presentation/people-grasp.js';

const dir=process.env.THIS_3D_ANATOMY_DIR;
const loads=dir&&WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(join(dir,'people-live.wasm'))))
  .some(e=>e.name==='load_metrics');

test('only recognised tools can load the socket, bounded in kilograms',()=>{
  equal(toolMass('weight',NaN),4);
  equal(toolMass('lamp'),.48);
  equal(toolMass('mic'),.32);
  equal(toolMass('weight',999),12);
  equal(toolMass('weight',-1),0);
  equal(toolMass(null,10),0);
});

test('ten seated plates keep their shape during closure, opposition and lifting',{skip:!dir},async()=>{
  for await(const {file,actor,camera} of fingerActors(dir)){
    const {mesh,plates}=actor.nails;
    const attr=mesh.geometry.attributes.position;
    equal(new Set(plates.map(p=>p.name)).size,10,file);
    const ref=new Map();
    const length=(a,b)=>new Vector3().fromBufferAttribute(attr,a).distanceTo(new Vector3().fromBufferAttribute(attr,b));
    for(const action of [{},{fingers:1},{pinch:1},{squeeze:.5},{squeeze:1},{tool:'weight',massKg:8,lift:1}]){
      actor.update(camera,800,0,undefined,false,action);
      for(const plate of plates){
        const {grid,name,start}=plate;
        ok(plate.widthM>.005&&plate.widthM<.021&&plate.lengthM>.006&&plate.lengthM<.024,file+name);
        const mid=Math.floor(grid.length/2);
        const spans=[length(start,start+grid.length-1),length(start+mid-6,start+mid+6)];
        if(!ref.has(name))ref.set(name,spans);
        spans.forEach((s,i)=>ok(Math.abs(s-ref.get(name)[i])<.000002,file+name));
        ok(grid.every(p=>p.clearance>=.000049&&p.clearance<.002),file+name);
        ok(plate.contour.every(p=>p.clearance>=.000049&&p.clearance<.002),file+name+' arc');
      }
    }
    camera.position.z=12;actor.update(camera,800,.1);
    equal(mesh.visible,false);
    equal(mesh.parent.material.userData.nailLayer.value,0);
    actor.update(camera,800,.1,undefined,false,{deferPadCamera:true});
    equal(mesh.visible,true,'focus a different hand while paused');
    equal(mesh.parent.material.userData.nailLayer.value,1);
    actor.update(camera,800,.1);
    equal(mesh.visible,false);
    camera.position.z=1;actor.update(camera,800,.2);
    equal(mesh.visible,true);
  }
});

test('effort follows side, mass and world moment arm, including changes while paused',{skip:!loads},async()=>{
  for await(const {actor,camera} of fingerActors(dir)){
    function pose(action,time=0){
      actor.update(camera,800,time,undefined,false,action);
      return actor.loads();
    }
    const a=pose({squeeze:1,side:'left'});
    equal(a[0].grip,1);equal(a[1].grip,0);
    const b=pose({squeeze:1,side:'right'});
    equal(b[0].grip,0);equal(b[1].grip,1);
    const lower=pose({tool:'weight',massKg:4,lift:0})[1];
    const action={tool:'weight',massKg:4,lift:1};
    const held=pose(action)[1],heavy=pose({...action,massKg:8})[1];
    ok(held.elbowNm>lower.elbowNm&&held.elbow>lower.elbow);
    ok(heavy.grip>held.grip&&heavy.elbow>held.elbow&&heavy.shoulder>held.shoulder);
    ok(Math.abs(heavy.elbowNm-2*held.elbowNm)<1e-6);
    actor.group.position.set(17,4,-40);
    actor.group.rotation.y=1.27;
    const yaw=pose(action)[1];
    ok(Math.abs(yaw.elbowNm-held.elbowNm)<1e-5);
    ok(Math.abs(yaw.shoulderNm-held.shoulderNm)<1e-5);
    const release=pose({},1/60);
    ok(release[1].grip>0&&release[1].grip<yaw.grip);
    deepEqual(pose({},1).map(a=>[a.grip,a.massKg]),[[0,0],[0,0]]);
    break;
  }
});
