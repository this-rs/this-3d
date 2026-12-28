import {test} from 'node:test';
import {ok} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';

test('the inlet blends into its watershed without a slope break along the chart diagonals',()=>{
  const {relief}=worldFrame(),d=.001;
  const jumps=[];
  // Cross all four diagonals between the local peaks and the far
  // catchment. A few actual ridge crests can have sharp gradients.
  for(const a of [-1,1])for(const b of [-1,1])for(let x=8501;x<28500;x+=199){
    const sample=t=>relief(a*(x+t),b*(x-t));
    jumps.push(Math.abs(sample(-d)-2*sample(0)+sample(d))/d);
  }
  jumps.sort((a,b)=>a-b);
  const p90=jumps[Math.floor(.9*jumps.length)];
  ok(p90<.004,'90th percentile slope jump: '+p90);
});
