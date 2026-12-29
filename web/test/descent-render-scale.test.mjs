import {test} from 'node:test';
import {equal} from 'node:assert/strict';
import {createRenderScale} from '../examples/descent/render-scale.js';

test('isolated stalls, idle time and CPU-limited input cannot cut resolution',()=>{
  const scale=createRenderScale();
  for(const ms of [0,250,2500,2750])equal(scale.sample(ms,40),false);
  for(let i=0;i<60;i++)equal(scale.sample(3000+i*250,12,true),false);
  equal(scale.ratio,1);
});

test('sustained GPU load and recovery have separate thresholds, a floor and a cooldown',()=>{
  for(const timed of [true,false]){
    const scale=createRenderScale();
    let t=0;
    const step=busy=>scale.sample(t+=250,timed?(busy?24:9):undefined,busy);
    for(let i=0;i<2;i++)equal(step(true),false);
    equal(step(true),true);
    equal(scale.ratio,.90);
    for(let i=0;i<6;i++)equal(step(true),false);
    for(let i=0;i<45;i++)step(true);
    equal(scale.ratio,.72);
    for(let i=0;i<10;i++)step(false);
    equal(scale.ratio,.72);
    for(let i=0;i<116;i++)step(false);
    equal(scale.ratio,1);
  }
});
