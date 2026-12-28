import {test} from 'node:test';
import {deepEqual,ok,equal} from 'node:assert/strict';
import {surfaceWater} from '../examples/descent/surface-water.js';

test('same storm at different frame cadences has identical stocks and drains after rain',()=>{
  const front=t=>({rain:t>=0&&t<300?20:0,temperature:8});
  const a=surfaceWater(front),b=surfaceWater(front);
  equal(a.update(0).soil.liquid,0);
  b.update(0);
  for(let i=1;i<=30;i++)a.update(i*10);
  for(let i=1;i<=1200;i++)b.update(i*.25);
  const end=a.update(300);
  deepEqual(end,b.update(300));
  ok(end.slope.liquid<end.soil.liquid&&end.soil.liquid<end.rock.liquid);
  const next=a.update(301.5);
  ok(next.soil.liquid>0&&next.soil.liquid<end.soil.liquid);
  deepEqual(next,b.update(301.5));
  equal(a.update(301.5),next);
  equal(a.update(0).soil.liquid,0);
});

test('landing in a storm starts with recent local precipitation and seeks cannot dump a trip',()=>{
  const water=surfaceWater(t=>({temperature:-5,snow:12}));
  const fresh=water.update(0);
  ok(Math.abs(fresh.soil.snow-.8)<1e-10);
  deepEqual(water.update(100000),fresh);
  ok(water.update(100001).soil.snow>fresh.soil.snow);
});

test('solar radiation melts exposed snow and thick cover slows the melt',()=>{
  function remaining(sun,cloudCover){
    const reservoir=surfaceWater(t=>({snow:t<0?15:0,temperature:0,cloudCover}));
    reservoir.update(0,0);
    return reservoir.update(100,sun).soil.snow;
  }
  ok(remaining(.9,0)<remaining(.9,1));
  ok(remaining(.9,1)<remaining(-.5,0));
});
