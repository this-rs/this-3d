import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {dailyCurve,lastDay,localSky,localTime,nextEclipse,nextFullMoon,referenceTime} from '../examples/descent/lunar-calendar.js';
import {worldFrame} from '../examples/descent/world.js';

test('local dates cross midnight, the date line and New Year with the solar hour',()=>{
  deepEqual(localTime(89,4.9,-89),{day:88,minute:1378});
  deepEqual(referenceTime(88,1378,-89),{day:89,hour:4.9});
  deepEqual(localTime(365,23,30),{day:366,minute:60});
  deepEqual(localTime(1,0,-180),{day:0,minute:720});
  equal(referenceTime(1,0,30),null);
  equal(referenceTime(lastDay,1439,-30),null);
  for(const lon of [-180,-123.456,0,30,123.456,180]){
    for(const minute of [0,1,719,720,1439]){
      const t=referenceTime(365,minute,lon);
      deepEqual(localTime(t.day,t.hour,lon),{day:365,minute});
    }
  }
});

test('one local day spans the tide and both lunar horizon crossings, including polar sites',()=>{
  const site=worldFrame(),{points,events}=dailyCurve(1,site);
  equal(points.length,97);
  deepEqual(events,[{rise:false,minute:373},{rise:true,minute:1135}]);
  for(const {rise,minute} of events){
    equal(localSky(1,minute+1,site).moon[1]>0,rise);
    equal(localSky(1,minute-1,site).moon[1]>0,!rise);
  }
  equal(points.at(-1).height,localSky(2,0,site).tide.height);
  deepEqual(dailyCurve(172,worldFrame(90,90)).events,[]);
});

test('eclipse search respects the local horizon, selects totality and skips the current event',()=>{
  const site=worldFrame(61,34);
  const event=nextEclipse(250,0,site);
  deepEqual(event,{day:251,minute:958});
  equal(localSky(event.day,event.minute,site).solarEclipse,1);
  equal(localSky(251,822,worldFrame()).solarEclipse,0);
  const next=nextEclipse(event.day,event.minute,site);
  equal(next.day,267);
  ok(localSky(next.day,next.minute,site).lunarEclipse>.89);
  const equator=nextEclipse(1,0,worldFrame());
  equal(equator.day,89);
  const sky=localSky(equator.day,equator.minute,worldFrame());
  ok(sky.moon[1]>0&&sky.lunarEclipse===1);
  equal(nextEclipse(lastDay,1438,worldFrame()),null);
});

test('full Moon shortcut looks for a dark sky and a visible Moon in the coming lunation',()=>{
  const site=worldFrame();
  const {day,minute}=nextFullMoon(1,0,site);
  equal(day,30);
  const sky=localSky(day,minute,site);
  ok(sky.fraction>.99&&sky.moonlight>.75&&sky.sun[1]<0);
  equal(nextFullMoon(172,720,worldFrame(90,90)),null);
});
