import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {hailJourney} from '../src/hail.js';
import {worldFrame} from '../examples/descent/world.js';
import {weatherField,cloudDetail} from '../examples/descent/weather.js';
import {createCloudColumns} from '../examples/descent/software-clouds.js';
import {beamObscuration,precipitationExtinction,fallout,precipitationAt,precipitationChart,rainImpacts} from '../examples/descent/precipitation.js';

const {basis}=worldFrame();
const dense={condensate:2800,base:5300,wind:[12,0,0]};
const empty={condensate:0,base:null,wind:dense.wind};
const query=(fn,y=0)=>precipitationAt({column:fn},basis,0,0,y,5000);

test('precipitation needs a dense source and cannot fall above the cloud base',()=>{
  equal(fallout(1000),0);
  equal(query(()=>empty).rain,0);
  equal(query(()=>dense,5600).snow,0);
  ok(query(()=>dense,1200).rain>0);
  equal(query(()=>dense,1210).rain,0);
  ok(query(()=>dense,1800).snow>10);
  const mixed=query(()=>dense,1030);
  equal(mixed.snow,mixed.rain);
  ok(mixed.rain>0);
});

test('fall time and horizontal transport distinguish the passing cloud from its shower',()=>{
  const past=query((x,y,z,t)=>x<-14000&&t<3300?dense:empty);
  ok(past.rain>10);
  equal(past.snow,0);
  equal(query((x,y,z,t)=>t>4000?dense:empty).rain,0);
  equal(query(x=>x>14000?dense:empty).rain,0);
  // Evaporation in the dry column consumes part of the falling water.
  ok(past.rain<query(()=>dense).rain);
});

test('real atmospheric cells give distinct rainy and snowy sites, independent of flight history',()=>{
  const fields={weather:weatherField(),cloudDensity:cloudDetail()};
  const columns=createCloudColumns(fields),shore=precipitationChart(columns,basis);
  const wet=shore.update(0,0,4,96360),profile=shore.showers.slice();
  ok(wet.rain>5&&wet.snow===0);
  ok(new Set(profile).size>1);
  equal(shore.update(0,0,4,0).rain,0);
  shore.update(1580,185,4700,96590);
  deepEqual(shore.update(0,0,4,96360),wet);
  deepEqual(shore.showers,profile);
  const mountain=worldFrame(-49,-20.5);
  const snow=precipitationAt(columns,mountain.basis,0,0,mountain.height(0,0),1500);
  ok(snow.snow>5&&snow.rain===0);
  fields.weather.dispose();
  fields.cloudDensity.dispose();
});

test('rain strikes use a time grid, respect the bank and conserve the impulse budget',()=>{
  function run(steps,rate){
    const hits=[],wake={impact(x,z,t,strength,impulse){hits.push([x,z,impulse]);}};
    let last=0;
    for(const now of steps){
      rainImpacts(wake,x=>x,0,0,now,last,now,rate);
      last=now;
    }
    return hits;
  }
  const whole=run([.5],5);
  deepEqual(whole,run([.125,.17,.34,.5],5));
  ok(whole.length>10&&whole.every(([x,z])=>x<0&&Math.abs(z)<=.6));
  ok(whole.reduce((s,[,,i])=>s+i,0)<5*1.44*8*.5/3600);
  deepEqual(run([.5],0),[]);
  deepEqual(run([1],12),[]);
});

test('liquid and porous ice have separate additive optical depths without a storm ceiling',()=>{
  const beta=precipitationExtinction;
  equal(beta(0,0),0);
  ok(beta(28,0)>beta(18,0));
  ok(beta(0,12)>beta(12,0)*4);
  const through=(r,s,d)=>Math.exp(-beta(r,s)*d);
  ok(Math.abs(through(9,8,50)-through(9,0,50)*through(0,8,50))<1e-12);
  ok(through(10,0,3)>.99&&through(10,0,3000)<.02);
});

test('direct light traverses only the wet portion of the path to the sun',()=>{
  const columns=new Float32Array(9);
  const east={x:.8,y:.6,z:0};
  equal(beamObscuration(columns,2500,east),0);
  columns[5]=.002;
  equal(beamObscuration(columns,0,east),0);
  equal(beamObscuration(columns,2500,{...east,x:-.8}),0);
  const haze=beamObscuration(columns,2500,east);
  ok(haze>.5&&haze<1);
  ok(beamObscuration(columns,250,east)<haze);
});

test('warm dry regions evaporate more of the same descending shower',()=>{
  const flux=(lat,lon,height)=>precipitationAt({column:()=>dense},worldFrame(lat,lon).basis,0,0,height,5000);
  const equator=flux(4,60,30),dry=flux(23,106.5,30);
  ok(equator.rain>dry.rain&&dry.rain>0);
  equal(flux(4,60,3400).snow,flux(23,106.5,3400).snow);
});

test('a convective column partitions a single source across all phases and meltwater',()=>{
  const cell={...dense,top:10100,updraft:26,supercooled:1.25};
  const mixed=query(()=>cell,1030),warm=query(()=>cell);
  ok(mixed.hail>0&&mixed.snow>0&&mixed.rain>0);
  ok(warm.hail>0&&warm.hail<mixed.hail);
  ok(warm.hailSpeed>warm.rainSpeed&&warm.rainSpeed>warm.snowSpeed);
  for(const h of [0,1030,1700,4900,5500]){
    const f=query(()=>cell,h);
    ok(Math.abs(f.emitted-f.evaporated-f.snow-f.rain-f.hail)<1e-10);
  }
  for(const change of [{updraft:0},{top:7400},{supercooled:0}])
    equal(query(()=>({...cell,...change})).hail,0);
  const ice=precipitationExtinction(0,0,5);
  ok(ice>0&&ice<precipitationExtinction(5,0));
  ok(Math.abs(precipitationExtinction(2,3,5)-precipitationExtinction(2,3)-ice)<1e-10);
});

test('the same lake experiences ordinary rain and a rarer storm with hail',()=>{
  const fields={weather:weatherField(),cloudDensity:cloudDetail()};
  const columns=createCloudColumns(fields);
  const fall=t=>precipitationAt(columns,basis,0,0,4,t);
  const shower=fall(96360),storm=fall(96480);
  equal(shower.hail,0);
  ok(storm.hail>2&&storm.rain>0&&storm.snow===0);
  // During the onset some water leaves with the film. The maximum
  // reaches this receiver a little later than the old bulk estimate.
  for(let t=96480;t<=96520;t++)ok(fall(t).hail>5);
  for(let t=96505;t<=96545;t++)ok(fall(t).hail>7);
  const {ground,release}=hailJourney(storm.hailColumn,true);
  deepEqual(storm.hailBody,ground);
  equal(storm.hailSpeed,ground.speed);
  equal(storm.hailLag,ground.time-release.time);
  ok(ground.shed>0&&ground.water>0&&ground.ice>ground.water);
  equal(shower.hailBody,null);
  ok(storm.updraft>14&&storm.updraft<=30&&storm.supercooled>.48&&storm.cloudDepth>3500);
  deepEqual(fall(96360),shower);
  fields.weather.dispose();
  fields.cloudDensity.dispose();
});

test('separate flight times recover one source budget across both arrival windows',()=>{
  const tower={...dense,top:10100,updraft:26,supercooled:1.25};
  const near=(a,b)=>ok(Math.abs(a-b)<1e-10,`${a} vs ${b}`);
  for(const altitude of [0,1500]){
    // Clear overhead. Wind is 12 m/s. The close source can only be
    // reached by the earlier arrival, the far one only by the later.
    const arrival=(fast,slow)=>query((x,y,z,t)=>{
      const recent=t>4500&&x<-1800&&x>-4200;
      const earlier=t<3700&&x<-10000;
      return fast&&recent||slow&&earlier?tower:empty;
    },altitude);
    const early=arrival(true,false),late=arrival(false,true),both=arrival(true,true);
    ok(early.hail>0&&early.snow===0);
    ok(early.hailLag>0&&early.hailLag<late.lag/2);
    equal(late.hail,0);
    ok(late.rain+late.snow>0);
    near(both.emitted,fallout(tower.condensate));
    const {release,ground}=hailJourney(early.hailColumn);
    near(early.hailLag,ground.time-release.time);
    near(early.rain,(early.emitted-early.evaporated)*ground.shed/(release.ice+release.water));
    for(const key of ['emitted','evaporated','rain','snow','hail'])
      near(early[key]+late[key],both[key]);
    for(const f of [early,late,both]){
      ok(f.evaporated>0);
      near(f.emitted,f.rain+f.snow+f.hail+f.evaporated);
    }
    if(!altitude)ok(early.rain>0,'meltwater follows the stones');
    else equal(early.rain,0);
  }
});
