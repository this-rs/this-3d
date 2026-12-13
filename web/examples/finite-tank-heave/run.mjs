import {createFiniteTankHeave} from './model.mjs';

const r=.3, s=.2, density=1000;
const model=createFiniteTankHeave({radius:r,area:.45,volume:.45,density,
  mass:density*Math.PI*s*s*(r-s/3),initialImmersion:.19});
const start=model.state();
let minSurface=Infinity,maxSurface=-Infinity,peakResidual=0,peakEnergyDrift=0;
for(let i=0;i<240;i++){
  const r=model.step(i),state=model.state();
  minSurface=Math.min(minSurface,state.surfaceY);
  maxSurface=Math.max(maxSurface,state.surfaceY);
  peakResidual=Math.max(peakResidual,Math.abs(r.energyResidualJ));
  peakEnergyDrift=Math.max(peakEnergyDrift,Math.abs(state.bodyEnergyJ-start.bodyEnergyJ+
    state.waterEnergyJ-start.waterEnergyJ));
}
console.log(JSON.stringify({start,end:model.state(),surfaceRangeM:maxSurface-minSurface,
  peakResidualJ:peakResidual,peakEnergyDriftJ:peakEnergyDrift},null,2));
