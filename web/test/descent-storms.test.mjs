import {test,after} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {weatherField,cloudDetail} from '../examples/descent/weather.js';
import {createCloudColumns} from '../examples/descent/software-clouds.js';
import {stormField,stormPotential,vortexPotential} from '../examples/descent/storms.js';
import {stormView} from '../examples/descent/storm-view.js';
import {precipitationAt} from '../examples/descent/precipitation.js';

const weather=weatherField(),cloudDensity=cloudDetail();
const columns=createCloudColumns({weather,cloudDensity});
after(()=>{weather.dispose();cloudDensity.dispose();});

test('column electrification needs deep, mixed-phase, rising condensate',()=>{
  const tower={condensate:3000,depth:4200,updraft:27,top:8900,freezing:2300};
  equal(stormPotential(tower),1);
  for(const change of [{depth:2300},{condensate:1250},{updraft:8},{freezing:8500},{freezing:-1100}])
    equal(stormPotential({...tower,...change}),0);
});

test('cyclogenesis needs warm open water, weak shear and latitude; a funnel needs moist rotating inflow',()=>{
  const tropical={strength:1,ocean:true,temperature:29,latitude:12,coverage:.9,shear:8,rotation:1,updraft:30,moisture:1};
  deepEqual(vortexPotential(tropical),{cyclone:1,tornado:0});
  for(const change of [{temperature:25},{latitude:0},{coverage:.4},{shear:14},{ocean:false}])
    equal(vortexPotential({...tropical,...change}).cyclone,0);
  const inland={...tropical,ocean:false,shear:20};
  deepEqual(vortexPotential(inland),{cyclone:0,tornado:1});
  for(const change of [{rotation:0},{moisture:.74},{strength:.5},{updraft:23},{shear:13}])
    equal(vortexPotential({...inland,...change}).tornado,0);
});

test('lake cell and return stroke survive seeks without changing the transported hail or adding draws in fair weather',()=>{
  const site=worldFrame(),view=stormView(columns,site,cloudDensity);
  const [,channel]=view.group.children;
  const before=precipitationAt(columns,site.basis,0,0,4,96480);
  const strike=view.update(96480,0,true);
  equal(strike.kind,'storm');
  ok(strike.lightning>.9&&strike.strength>.8&&strike.gust>5);
  ok(channel.visible&&channel.geometry.instanceCount>0&&channel.geometry.instanceCount<=320);
  const path=channel.geometry.attributes.leader.array.slice();
  ok(path.every(Number.isFinite));
  ok(view.update(96480.19,1,true).lightning>.5);
  equal(view.update(96481,2,true).lightning,0);
  equal(view.update(0,0,true).kind,'clear');
  ok(view.group.children.every(mesh=>!mesh.visible));
  for(let t=0;t<400000;t+=41000)view.update(t,t,true);
  deepEqual(view.update(96480,0,true),strike);
  deepEqual(channel.geometry.attributes.leader.array,path);
  deepEqual(precipitationAt(columns,site.basis,0,0,4,96480),before);
  ok(before.hail>0);
  view.dispose();
});

test('real sites separate ocean and land modes and share the wind between draws',()=>{
  const ocean=stormField(columns,worldFrame(-12,-78))(246960);
  equal(ocean.kind,'cyclone');
  ok(ocean.cyclone>.8&&ocean.tornado===0&&ocean.shear<12);
  const land=stormView(columns,worldFrame(18,69),cloudDensity);
  const event=land.update(566643,12,true);
  equal(event.kind,'tornado');
  ok(event.tornado>.3&&event.cyclone===0&&event.shear>14);
  ok(land.group.children[0].visible);
  equal(land.wind.value.x,event.east);
  equal(land.wind.value.y,event.south);
  equal(land.wind.value.z,12);
  equal(land.wind.value.w,event.strength);
  land.dispose();
});

test('repeated camera samples do not re-integrate the 3 km grid',()=>{
  let reads=0;
  const sample=stormField({column(...args){reads++;return columns.column(...args);}},worldFrame());
  const first=sample(96480);
  ok(reads>0&&reads<=50);
  const count=reads;
  for(let i=0;i<500;i++)sample(96480+i/60);
  equal(reads,count);
  deepEqual(sample(96480),first);
  sample(96490);
  equal(reads,1.5*count);
});

test('uniform rising air cannot create a rotating funnel between grid nodes',()=>{
  const slab={base:4500,top:9200,condensate:3100,updraft:30,wind:[29,0,0]};
  const field=stormField({column:()=>slab},worldFrame(11.031,15.683));
  const storm=field(1032);
  ok(storm.strength>.9&&storm.shear>14);
  ok(storm.rotation<1e-12);
  equal(storm.tornado,0);
});
