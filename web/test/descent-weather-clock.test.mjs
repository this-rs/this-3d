import {Matrix3,Vector3} from 'three';
import {atmosphere} from '../examples/descent/weather.js';
import {radius} from '../examples/descent/site.js';

import {test} from 'node:test';
import {equal,throws} from 'node:assert/strict';
import {weatherClock} from '../examples/descent/weather-clock.js';

test('weather depends on elapsed time, not camera samples or dropped frames',()=>{
  const continuous=weatherClock(1300),sparse=weatherClock(1300);
  for(let i=0;i<7200;i++)continuous.at(1300+i*1000/60);
  equal(continuous.at(121300),120);
  equal(sparse.at(121300),120);
  equal(sparse.at(1300),0);
});
test('a change of rate keeps the weather continuous, even across a late RAF',()=>{
  const clock=weatherClock(100);
  equal(clock.running,true);
  clock.setRate(30,1100);
  equal(clock.at(1090),1);
  equal(clock.at(1100),1);
  clock.setRate(0,3100);
  equal(clock.running,false);
  equal(clock.at(410000),61);
  clock.setRate(1,410000);
  equal(clock.at(411000),62);
  for(const rate of [-1,NaN,Infinity])throws(()=>clock.setRate(rate,411000),RangeError);
});

test('advection moves parcels on the sphere and commutes with changing chart',()=>{
  const air=atmosphere(),basis=new Matrix3();
  const polar=new Matrix3().set(0,-1,0,1,0,0,0,0,1);
  const surface=new Vector3(0,radius,0);
  const {transport,mixing,shear}=air.uniforms;
  for(const time of [0,1,120,4523,86400,86400*365]){
    equal(air.update(time,basis),true);
    const fixed=surface.clone().applyMatrix3(transport.value);
    equal(Math.abs(fixed.length()-radius)<1e-7,true);
    equal(Math.abs(transport.value.determinant()-1)<1e-12,true);
    if(time===1){
      equal(Math.abs(fixed.x+16)<.02,true);
      equal(Math.abs(fixed.z+7)<.1,true);
    }
    const before=mixing.value.clone(),wind=shear.value.clone();
    equal(air.update(time,polar),false);
    const rotated=new Vector3(radius,0,0).applyMatrix3(transport.value);
    equal(rotated.distanceTo(fixed)<1e-7,true);
    equal(mixing.value.equals(before)&&shear.value.equals(wind),true);
  }
  air.update(0,basis);
  equal(transport.value.equals(basis),true);
  equal(mixing.value.lengthSq()+shear.value.lengthSq(),0);
});
