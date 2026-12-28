import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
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
