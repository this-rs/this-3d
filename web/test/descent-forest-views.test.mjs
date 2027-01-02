import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {forestSun,forestViews} from '../examples/descent/forest-views.js';
import {sceneStart} from '../examples/descent/scene-start.js';
import {worldFrame} from '../examples/descent/world.js';
import {projectSun,solarDirection} from '../src/solar-position.js';
import {gpuTour,tourRoute} from '../examples/descent/gpu-tour.js';

function elevation({lat,lon},{solarHour,solarDay}){
  const sun=solarDirection(solarHour,solarDay);
  return Math.asin(projectSun(worldFrame(lat,lon).basis,sun)[1])*180/Math.PI;
}

test('GPU zoom routes approach the same crown and crossing twice with the eye in motion',()=>{
  for(const [name,site,limit] of [['bois','#epicea',.778],['bourg','#bourg',.785]]){
    const route=tourRoute('#mesure-'+name),start=sceneStart(site);
    equal(route.scene,site);
    const path=[];
    let loading=true;
    const draw=gpuTour({waiting:()=>loading,draw:(p,look)=>path.push({p,...look})},route);
    equal(draw(0),undefined);
    equal(path.length,0);
    loading=false;
    for(let i=0;i<=600;i++)equal(draw(i/60),0);
    for(const i of [0,300,600]){
      equal(path[i].p,start.progress);
      equal(path[i].yaw,start.yaw);
      equal(path[i].pitch,start.pitch);
      equal(path[i].time,i/60);
    }
    for(const i of [150,450])ok(Math.abs(path[i].p-limit)<1e-8);
    for(let i=1;i<path.length;i++){
      ok(Math.abs(path[i].p-path[i-1].p)<.003);
      equal(path[i].x,start.x);
      equal(path[i].z,start.z);
    }
  }
});

test('the forest menu reaches each camera in daylight, with low sun for the valleys',()=>{
  const html=readFileSync(new URL('../examples/descent/index.html',import.meta.url),'utf8');
  const menu=html.split('<select id="forest-site"')[1].split('</select>')[0];
  const hashes=Array.from(menu.matchAll(/value="(#[a-z]+)"/g),m=>m[1]);
  deepEqual(hashes.sort(),[...forestViews.keys()].sort());
  for(const hash of hashes){
    equal(sceneStart(hash).progress,hash==='#bourg'?.725:1,hash);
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
