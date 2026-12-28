import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {forestSun,forestViews} from '../examples/descent/forest-views.js';
import {sceneStart} from '../examples/descent/scene-start.js';
import {worldFrame} from '../examples/descent/world.js';
import {projectSun,solarDirection} from '../src/solar-position.js';

function elevation({lat,lon},{solarHour,solarDay}){
  const sun=solarDirection(solarHour,solarDay);
  return Math.asin(projectSun(worldFrame(lat,lon).basis,sun)[1])*180/Math.PI;
}

test('the forest menu reaches each ground camera in daylight, with low sun for the valleys',()=>{
  const html=readFileSync(new URL('../examples/descent/index.html',import.meta.url),'utf8');
  const menu=html.split('<select id="forest-site"')[1].split('</select>')[0];
  const hashes=Array.from(menu.matchAll(/value="(#[a-z]+)"/g),m=>m[1]);
  deepEqual(hashes.sort(),[...forestViews.keys()].sort());
  for(const hash of hashes){
    equal(sceneStart(hash).progress,1,hash);
    const angle=elevation(forestViews.get(hash),forestSun(hash,new URLSearchParams()));
    ok(angle>0,hash);
    if(hash==='#pins'||hash==='#contrejour')ok(angle<10,hash);
  }
});

test('all four regional stops have a morning sun at flight and walking height',()=>{
  for(const [lat,lon] of [[4,122],[39,-84],[-63,-174],[-48,-140]]){
    const flight=forestSun('#vol='+lat.toFixed(7)+','+lon.toFixed(7)+',0.82000000',new URLSearchParams());
    deepEqual(flight,forestSun('#sol='+lat+','+lon,new URLSearchParams()));
    ok(Math.abs((flight.solarHour+lon/15+24)%24-9.5)<1e-10);
    ok(elevation({lat,lon},flight)>20);
  }
});

test('explicit solar settings override each component independently and ordinary routes have no preset',()=>{
  const settings=new URLSearchParams('heure=0&jour=355');
  for(const hash of [...forestViews.keys(),'#sol=-63,-174']){
    deepEqual(forestSun(hash,settings),{solarHour:0,solarDay:355});
  }
  deepEqual(forestSun('#pins',new URLSearchParams('jour=1')),{solarHour:13.8048,solarDay:1});
  deepEqual(forestSun('#feuilles',new URLSearchParams('heure=12')),{solarHour:12,solarDay:172});
  deepEqual(forestSun('#contrejour',new URLSearchParams('heure= &jour=-1')),{solarHour:23.8855,solarDay:80});
  for(const hash of ['#vol=4,121,0.82','#sol=4,122.001','#monde=4,122','#traversee-nuage=39,-84','#lac']){
    equal(forestSun(hash,settings),undefined);
  }
});
