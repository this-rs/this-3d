import {PerspectiveCamera, Vector3} from 'three';
import test from 'node:test';
import {equal, deepEqual, ok} from 'node:assert/strict';
import {wheelSpray} from '../examples/rainy-street/spray.js';
import {fleet,traffic} from '../examples/rainy-street/traffic.mjs';

function vectors(geometry){
  const n=geometry.instanceCount*4;
  return ['origin','motion'].map(name=>geometry.getAttribute(name).array.slice(0,n));
}

test('rainy street: dry contact at rest, airborne spray on moving tyres, reversible seek',()=>{
  const rig=wheelSpray(fleet), geometry=rig.root.geometry;
  const stopped=wheelSpray(fleet.map(car=>({...car,speed:0})));
  stopped.update(1.335,traffic(1.335));
  equal(stopped.root.geometry.instanceCount,0);
  rig.update(1.335,traffic(1.335));
  const snapshot=vectors(geometry);
  ok(geometry.instanceCount>0);
  for(const a of snapshot)ok(a.every(Number.isFinite));
  for(let i=1;i<snapshot[0].length;i+=4)ok(snapshot[0][i]>0);
  rig.update(6.43,traffic(6.43));
  rig.update(1.335,traffic(1.335));
  deepEqual(vectors(geometry),snapshot);
});

test('rainy street: emission and velocity turn with a car entering a cross street',()=>{
  const rig=wheelSpray([{speed:8}]);
  function pose(yaw) {
    rig.update(.6,[{position:[0,0,0],rotation:[0,yaw,0]}]);
    return vectors(rig.root.geometry);
  }
  const straight=pose(0), across=pose(90);
  for(let k=0;k<2;k++){
    const a=straight[k], b=across[k];
    equal(a.length,b.length);
    for(let i=0;i<a.length;i+=4){
      ok(Math.abs(b[i]-a[i+2])<1e-6);
      ok(Math.abs(b[i+2]+a[i])<1e-6);
      equal(b[i+1],a[i+1]);
      equal(b[i+3],a[i+3]);
    }
  }
});

test('rainy street: no stationary buffers, and skipping a wheel preserves all visible particles',()=>{
  const moving=fleet.filter(car=>car.speed>0);
  const inactive=wheelSpray([{speed:0}]);
  equal(inactive.root.geometry.getAttribute('origin').array.byteLength,0);
  const complete=wheelSpray(fleet),culled=wheelSpray(fleet);
  equal(complete.root.geometry.getAttribute('origin').count,
    wheelSpray(moving).root.geometry.getAttribute('origin').count);
  const camera=new PerspectiveCamera(46,16/9,.06,145);
  const p=new Vector3();
  function visible(rig){
    const geometry=rig.root.geometry;
    const points=geometry.getAttribute('origin'), motion=geometry.getAttribute('motion');
    const result=[];
    for(let i=0;i<geometry.instanceCount;i++){
      p.fromBufferAttribute(points,i).project(camera);
      if(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=1){
        result.push(...points.array.subarray(i*4,i*4+4),...motion.array.subarray(i*4,i*4+4));
      }
    }
    return result;
  }
  let skipped=0,seen=0;
  // Include cuts between cameras and non-monotone seeks after long gaps.
  for(const t of [0,.28,1.51,2.52,4.9,5.48,6.17,8.5,5.48,1.51]){
    const poses=traffic(t);
    complete.update(t,poses);
    for(const angle of [-.068,.219,-.167]){
      camera.position.set(angle>0?1.86:0,angle>0?.697:1.217,angle>0?-1:0);
      camera.rotation.set(angle>0?-.043:-.118,angle,0,'YXZ');
      camera.updateMatrixWorld();
      culled.update(t,poses,camera);
      const points=visible(culled);
      deepEqual(points,visible(complete));
      skipped+=complete.root.geometry.instanceCount-culled.root.geometry.instanceCount;
      seen+=points.length/8;
    }
  }
  ok(skipped>0 && seen>0);
});
