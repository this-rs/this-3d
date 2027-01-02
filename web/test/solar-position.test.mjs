import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {Vector3} from 'three';
import {globalSun,localSun,projectSun,solarDirection,solarTime} from '../src/solar-position.js';
import {worldFrame} from '../examples/descent/world.js';

function close(actual,expected,tolerance=1e-14){
  equal(actual.length,expected.length);
  actual.forEach((v,i)=>ok(Math.abs(v-expected[i])<tolerance,actual+' vs '+expected));
}

test('equinoctial sun rises in the east, transits the reference meridian and sets in the west',()=>{
  close(solarDirection(0,80),[0,-1,0]);
  close(solarDirection(6,80),[1,0,0]);
  close(solarDirection(12,80),[0,1,0]);
  close(solarDirection(18,80),[-1,0,0]);
  deepEqual(solarDirection(24,80),solarDirection(0,80));
  close(localSun(worldFrame(0,90).basis,6),[0,1,0]);
  close(localSun(worldFrame(0,-90).basis,6),[0,-1,0]);
  close(localSun(worldFrame(45,0).basis,12),[0,Math.SQRT1_2,Math.SQRT1_2]);
});

test('northern summer has polar day, southern summer has polar night at the north pole',()=>{
  const declination=day=>Math.asin(-solarDirection(12,day)[2])*180/Math.PI;
  ok(Math.abs(declination(172)-23.44)<.01);
  ok(Math.abs(declination(266))<.2);
  ok(Math.abs(declination(355)+23.44)<.01);
  for(const hour of [0,6,12,18,24]){
    for(const lat of [-90,90]){
      const {basis}=worldFrame(lat,153);
      ok(Math.sign(lat)*localSun(basis,hour,172)[1]>.39);
      ok(Math.sign(lat)*localSun(basis,hour,355)[1]<-.39);
    }
  }
});

test('the legacy local default is exact at startup and follows a fixed global direction thereafter',()=>{
  const expected=new Vector3(.748,.36,-.567).normalize().toArray();
  for(const [lat,lon] of [[0,0],[-48,-140],[90,37],[-90,-29],[39,180]]){
    const {basis}=worldFrame(lat,lon);
    deepEqual(localSun(basis),expected);
    deepEqual(localSun(basis,null,355),expected);
    const sun=globalSun(basis,null);
    close(projectSun(basis,sun),expected);
    const opposite=worldFrame(-lat,lon>0?lon-180:lon+180).basis;
    close([projectSun(opposite,sun)[1]],[-expected[1]]);
    deepEqual(globalSun(basis,13.25,17),solarDirection(13.25,17));
  }
  localSun(worldFrame().basis)[0]=0;
  deepEqual(localSun(worldFrame().basis),expected);
});

test('the inverse selects the right season and preserves time through the year boundary',()=>{
  for(let day=1;day<=365;day++){
    const hour=(day*7.375)%24,sun=solarDirection(hour,day);
    close([Math.hypot(...sun)],[1]);
    const restored=solarTime(sun,day);
    equal(restored.day,day);
    close([restored.hour],[hour]);
  }
  equal(solarTime([0,1,0],270).day,266);
  equal(solarTime([0,1,0],80).day,80);
  equal(solarTime([0,1,-2]).day,173);
  equal(solarTime([0,1,2]).day,356);
});

test('invalid solar inputs cannot propagate nonfinite directions to the renderer',()=>{
  for(const hour of [-1,24.01,Infinity,NaN,'12'])throws(()=>solarDirection(hour),RangeError);
  for(const day of [0,366,Infinity,NaN,'80'])throws(()=>solarDirection(12,day),RangeError);
  for(const v of [[0,0,0],[1,NaN,0],[0,Infinity,1]])throws(()=>solarTime(v),RangeError);
});
