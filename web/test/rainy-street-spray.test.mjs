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
