// Nominal yield stress (Pa), stiffness (Pa), available pore collapse (m).
// The turf root mat supports the shoe before the mineral layer gives way.
// These are tunable coefficients, not a calibration for a particular site.
const soils={
  snow:[2400,37000,.089],
  sand:[7600,68000,.037],
  // Loose submerged sand yields early. Limited drainage under a short
  // pulse restricts the available collapse, even under a heavy load.
  saturatedSand:[3600,52000,.026],
  loam:[15800,104000,.014],
  grass:[18100,126000,.008],
  rock:[3e6,9e6,0],
};

export function sinkage(material,force,area,prior=0){
  const [yieldStress,stiffness,limit]=soils[material];
  if(!(force>0&&area>0)||!limit)return 0;
  // Irreversible compression of the remaining void space. Only a new
  // loading cycle may use a new prior, never a repeated render.
  const excess=Math.max(0,force/area-yieldStress);
  if(!excess)return 0;
  const settled=Math.min(limit,Math.max(0,prior));
  return settled+(limit-settled)*(-Math.expm1(-excess/stiffness));
}

export function contactArea(phase,wetsuit,rest=false){
  return (rest?.017:[.010,.023,.013][phase])*(wetsuit?.78:1);
}

// World-space tangential motion as two 4-bit components. Reserve zero
// for a stationary load and pre-shear journals.
export function soilShear({vx=0,vz=0,standing}){
  if(standing||Math.hypot(vx,vz)<.08)return 0;
  const component=v=>8+Math.round(7*Math.tanh(v/2.5));
  return component(vx)+16*component(vz);
}
