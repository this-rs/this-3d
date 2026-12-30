import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {lightSpectrum,lunarExtinction,stellarColor} from '@this-rs/3d/light-spectrum';
import {lunarSky} from '@this-rs/3d/lunar-sky';

const at=(y,moon=y)=>lightSpectrum({sun:[0,y,0],moon:[0,moon,0]});

test('direct beams redden through more air and lunar soil reflects less blue',()=>{
  const high=at(1),low=at(.05),night=at(-1,1);
  deepEqual(night.lunarTint,high.lunarTint);
  ok(low.solarTint[2]<high.solarTint[2]);
  ok(low.lunarTint[1]<high.lunarTint[1]);
  ok(high.lunarTint[2]<high.solarTint[2]);
  ok(high.skyTint[2]>high.skyTint[0]);
  for(let i=-100;i<=100;i++){
    for(const channels of Object.values(at(i/100))){
      equal(Math.max(...channels),1);
      ok(channels.every(x=>x>=0&&x<=1));
    }
  }
  throws(()=>at(NaN),RangeError);
  ok(stellarColor(-.2)[2]>stellarColor(1.7)[2]);
  throws(()=>stellarColor(5),RangeError);
});

test('photopic transmission rises continuously above the geometric horizon',()=>{
  equal(lunarExtinction(-.001),0);
  equal(lunarExtinction(0),0);
  for(let i=1;i<=1024;i++)ok(lunarExtinction(i/1024)>lunarExtinction((i-1)/1024));
  equal(lunarExtinction(1),1);
});

test('both high quarters return about a tenth of full Moon light, with different limbs',()=>{
  const full=lunarSky(1,0),last=lunarSky(8,6),first=lunarSky(23,18);
  equal(first.waxing,true);
  equal(last.waxing,false);
  for(const quarter of [first,last]){
    ok(quarter.moon[1]>.95&&Math.abs(quarter.fraction-.5)<.05);
    const flux=quarter.moonlight/full.moonlight;
    ok(flux>.06&&flux<.14);
  }
  ok(lunarSky(16,12).moonlight<.001);
  equal(lunarSky(1,12).moonlight,0);
});
