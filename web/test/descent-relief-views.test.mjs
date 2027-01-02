import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {reliefViews,sceneStart} from '../examples/descent/scene-start.js';
import {forestSun} from '../examples/descent/forest-views.js';
import {route} from '../examples/descent/site.js';

// Keep the reference shots fixed even if the height field or safe spawn changes.
test('the five grazing cameras reproduce the absolute angles and daylight of the ground profiles',()=>{
  const landing=route(1);
  for(const [name,lat,lon,solarHour,solarDay,x,z,yaw,pitch] of [
    ['roche',-49.19686,-29.55858,13,355,0,-4,0,.601423632],
    ['terre',0,0,12,80,1,-4.5,0,-.281924477],
    ['herbe',0,0,12,80,3.1,-4.9,0,-.293251592],
    ['sable',0,0,12,80,-10.4,-31.8,-.42,-.136216181],
    ['neige',-49,-20.5,12.8,355,0,-4,0,-.109457605],
  ]){
    const hash='#relief-'+name,site=reliefViews.get(hash);
    const pose=sceneStart(hash,{spawn:{x:12,z:21}});
    deepEqual([site.lat,site.lon],[lat,lon]);
    deepEqual(forestSun(hash,new URLSearchParams('meteo=0')),{solarHour,solarDay});
    deepEqual(forestSun(hash,new URLSearchParams('heure=0&jour=1')),{solarHour:0,solarDay:1});
    deepEqual([pose.progress,pose.third,pose.grazing],[1,false,true]);
    deepEqual([pose.x,pose.z,pose.yaw+landing.yaw],[x,z,yaw]);
    ok(Math.abs(pose.pitch+landing.pitch-pitch)<1e-9,hash);
  }
  equal(sceneStart('#relief-mer'),undefined);
  for(const hash of ['#sable','#neige','#sentier','#sol'])ok(!sceneStart(hash).grazing);
});
