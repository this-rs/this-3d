import {createLinearSurfaceWaves} from './model.mjs';
const tank=createLinearSurfaceWaves({length:4,width:1.5,depth:.6,
  modes:[{mode:1,eta:[.005,0],phi:[0,.015]},{mode:3,eta:[.0008,0],phi:[.001,0]}]});
let peakDrift=0,peakElevation=0;
for(let i=0;i<240;i++){
  const r=tank.step(i);
  peakDrift=Math.max(peakDrift,Math.abs(r.energyResidualJ));
  peakElevation=Math.max(peakElevation,Math.abs(tank.sample(.51).elevationM));
}
console.log(JSON.stringify({state:tank.state(),sample:tank.sample(.51,-.2),
  peakEnergyDriftJ:peakDrift,peakElevationM:peakElevation},null,2));
