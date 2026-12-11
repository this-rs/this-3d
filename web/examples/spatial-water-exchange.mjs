import {performance} from 'node:perf_hooks';
import {createSpatialWaterExchange1D} from '@this-rs/3d/spatial-water-exchange';

const spec={cellWidth:.2,density:1000,bodyMass:2,initialBodyVelocity:2,depth:Array(81).fill(1)};
const model=await createSpatialWaterExchange1D(spec);
try{
  const sum=values=>values.reduce((a,b)=>a+b*spec.cellWidth,0);
  const samples=[];
  let maxMomentumError=0,maxVolumeError=0;
  let exchangeReceipt;
  // Ten warm-up ticks with the water at rest, then one exchange and 99 coast ticks.
  for(let tick=0;tick<110;tick++){
    const start=performance.now();
    const receipt=await model.step(tick,tick===10?1.25:undefined);
    if(tick>=10)samples.push(performance.now()-start);
    if(tick===10)exchangeReceipt=receipt;
    const state=model.state();
    maxMomentumError=Math.max(maxMomentumError,
      Math.abs(state.bodyMass*state.bodyVelocity+spec.density*sum(state.water.discharge)-4));
    maxVolumeError=Math.max(maxVolumeError,Math.abs(sum(state.water.depth)-16.2));
  }
  samples.sort((a,b)=>a-b);
  const {world,water}=model.checkpoint();
  console.log(JSON.stringify({ticks:samples.length,msP50:samples[49],msP95:samples[94],
    worldSnapshotBytes:world.physics.bytes.byteLength,waterStateBytes:water.depth.byteLength+water.discharge.byteLength,
    actualBodyImpulse:exchangeReceipt.measuredBodyImpulse,maxMomentumError,maxVolumeError},null,2));
}finally{model.dispose();}
