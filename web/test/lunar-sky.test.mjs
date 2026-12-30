import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {lunarSky} from '@this-rs/3d/lunar-sky';
import {solarAtTime,solarDirection} from '../src/solar-position.js';
import {worldFrame} from '../examples/descent/world.js';

const at=(day,hour,lat=0,lon=0)=>lunarSky(day,hour,worldFrame(lat,lon).basis,solarDirection(hour,day));
const close=(a,b,tolerance=1e-12)=>ok(Math.abs(a-b)<tolerance,a+' vs '+b);

test('the Moon waxes and wanes, sets and reflects less light as a crescent',()=>{
  const full=lunarSky(1,0),last=lunarSky(8,0),dark=lunarSky(16,0),first=lunarSky(23,18);
  ok(full.fraction>.99&&full.moonlight>1);
  ok(dark.fraction<.01&&dark.moonlight===0);
  ok(last.fraction>.45&&last.fraction<.55&&!last.waxing);
  ok(first.fraction>.45&&first.fraction<.55&&first.waxing);
  ok(first.moonlight>0&&first.moonlight<full.moonlight*.4);
  const below=lunarSky(1,12);
  ok(below.moon[1]<0&&below.fraction>.99);
  equal(below.moonlight,0);
  ok(lunarSky(1+29.53059,0).fraction>.99);
  ok(lunarSky(1+27.55455/2,0).distanceKm>full.distanceKm*1.1);
});

test('one continuous clock crosses midnight, the solar year and the lunar node',()=>{
  for(const d of [1,28,75,365,730,9999]){
    deepEqual(lunarSky(d,24),lunarSky(d+1,0));
    const a=lunarSky(d,23.99999),b=lunarSky(d+1,0);
    a.moon.forEach((v,i)=>close(v,b.moon[i],.000003));
  }
  ok(Math.abs(lunarSky(366,0).fraction-lunarSky(1,0).fraction)>.5);
  for(const lat of [-90,-63,0,45,90]){
    const a=at(30,19,lat,-180),b=at(30,19,lat,180);
    close(Math.hypot(...a.positionKm),a.distanceKm,1e-8);
    close(Math.hypot(...a.moon),1);
    a.moon.forEach((v,i)=>close(v,b.moon[i]));
    close(a.moonRadius,Math.asin(1737.4/Math.hypot(a.positionKm[0],a.positionKm[1]-6371,a.positionKm[2])));
  }
});

test('parallax confines the solar eclipse to the right sites and lunar shadow is global',()=>{
  const total=at(251,14.1,50,45);
  equal(total.solarEclipse,1);
  equal(total.lunarEclipse,0);
  ok(total.sun[1]>0&&total.moonRadius>total.sunRadius);
  equal(at(251,14.1).solarEclipse,0);
  equal(at(251,16,50,45).solarEclipse,0);
  // The telescope presets put both eclipses above the local horizon.
  equal(at(251,13.7,61,34).solarEclipse,1);
  for(const hour of [13.3,14.1]){
    const coverage=at(251,hour,61,34).solarEclipse;
    ok(coverage>.5&&coverage<.6);
  }
  ok(at(89,5.9,-4,-89).moon[1]>.99);
  const annular=at(75,11.2,-58,70);
  ok(annular.moonRadius<annular.sunRadius&&annular.solarEclipse>.89&&annular.solarEclipse<.92);
  const blood=at(89,5.9,0,-60);
  ok(blood.moon[1]>.8&&blood.fraction>.99);
  equal(blood.lunarEclipse,1);
  equal(blood.moonlight,0);
  equal(at(89,5.9,0,120).lunarEclipse,1);
  const partial=at(267,.8);
  ok(partial.lunarEclipse>.8&&partial.lunarEclipse<1&&partial.moonlight>0);
  equal(at(1,0).lunarEclipse,0);
  equal(at(16,12).solarEclipse,0);
});

test('spring tides exceed neaps and the horizontal tide is the potential gradient',()=>{
  function span(day){
    const heights=Array.from({length:97},(_,i)=>lunarSky(day,i/4).tide.height);
    return Math.max(...heights)-Math.min(...heights);
  }
  ok(Math.min(span(1),span(16))>1.6*Math.max(span(8),span(23)));
  const lat=33,lon=44,step=.0001,d=6371000*step*Math.PI/180;
  const tide=(a,b)=>at(45,11,a,b).tide;
  const {east,south}=tide(lat,lon);
  const dx=d*Math.cos(lat*Math.PI/180);
  close(east,9.81*(tide(lat,lon+step).height-tide(lat,lon-step).height)/(2*dx),1e-15);
  close(south,9.81*(tide(lat-step,lon).height-tide(lat+step,lon).height)/(2*d),1e-15);
  close(tide(lat,lon).height,tide(-lat,lon-180).height);
});

test('reject invalid instants and frames before passing light to a renderer',()=>{
  for(const args of [[0,12],[Infinity,0],[1,-1],[1,24.1],[1,'12'],[1,0,[]],
    [1,0,Array(9).fill(NaN)],[1,0,Array(9).fill(0)],[1,0,[1,0,0,1,0,0,0,0,1]],
    [1,0,undefined,['1',0,0]],[1,0,undefined,[0,0,0]]])throws(()=>lunarSky(...args),RangeError);
});

test('the penumbra dims the Moon before first umbral contact without changing tides',()=>{
  const site=worldFrame(-4,-89);
  let previous=1;
  for(const hour of [3.5,4,4.5,5,6]){
    const sky=lunarSky(89,hour,site.basis);
    deepEqual(sky,lunarSky(89,hour,site.basis,solarAtTime(hour,89)));
    ok(sky.lunarTransmission<previous&&sky.lunarTransmission>=0);
    ok(sky.lunarTransmission<=1-sky.lunarEclipse);
    if(hour<=4)equal(sky.lunarEclipse,0);
    if(hour===4)ok(sky.lunarTransmission>.75&&sky.lunarTransmission<.85);
    if(hour===6){
      equal(sky.moonlight,0);
      ok(sky.tide.height>.4);
    }
    previous=sky.lunarTransmission;
  }
  equal(lunarSky(89,9,site.basis).lunarTransmission,1);
});
