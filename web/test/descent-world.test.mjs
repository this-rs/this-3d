import {test} from 'node:test';
import {ok,equal,throws,deepEqual} from 'node:assert/strict';
import {worldFrame,pickLocation} from '../examples/descent/world.js';
import {radius as R,orbitHeight,grid,eyeHeight,elevation} from '../examples/descent/site.js';
import {selectRings} from '../presentation/planet-rings.js';

test('a selected point retains its height after recentering, including at the poles and chart overlap',()=>{
  for(const [lat,lon] of [[0,0],[0,90],[0,-90],[0,180],[89,76],[90,0],[-90,0],[27,172],[-36,-155]]){
    const frame=worldFrame(lat,lon);
    for(const [x,z] of [[.03125,.0625],[317,-113],[103070,23219],[2100901,4510987]]){
      const site=frame.location(x,R-(x*x+z*z)/(4*R),z);
      const delta=worldFrame(site.lat,site.lon).height(0,0)-frame.height(x,z);
      ok(Math.abs(delta)<1e-5,'height drift in metres '+delta);
    }
    const lod=selectRings(grid.levels,grid.minStep,eyeHeight,768);
    equal(lod.spacing,1/32);
    ok(Math.abs(frame.height(.03,0)-frame.height(0,0))>1e-8);
  }
  for(const [x,z] of [[0,0],[4,-33],[0,-47.2],[-21,26]])
    ok(Math.abs(worldFrame().height(x,z)-elevation(x,z))<1e-10);
  throws(()=>worldFrame(NaN,0),RangeError);
  throws(()=>worldFrame(0,181),RangeError);
});

test('globe picking rejects the sky and transforms the hit through the current geographic frame',()=>{
  const origin={x:0,y:orbitHeight,z:0};
  for(const [lat,lon] of [[0,0],[10,20],[-45,120],[0,180]]){
    const frame=worldFrame(lat,lon);
    const point=pickLocation(frame,origin,{x:0,y:-1,z:0});
    ok(Math.abs(point.lat-lat)<1e-9&&Math.abs(point.lon-lon)<1e-9);
    equal(pickLocation(frame,origin,{x:1,y:0,z:0}),null);
    equal(pickLocation(frame,origin,{x:0,y:1,z:0}),null);
    deepEqual(frame.basis,worldFrame(lat,lon).basis);
  }
});
