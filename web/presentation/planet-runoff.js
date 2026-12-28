// One design storm, integrated over its whole duration. Equal-area cells
// carry water and suspended solids as equivalent depths (m). This estimates
// soil moisture and alluvium, not the instantaneous water surface. The DEM
// is read-only: the same terrain remains authoritative for feet and waves.
export function solveSurfaceRunoff({elevation:bed,size,spacing:step,rainfall:rain=.012}={}){
  if(!Number.isInteger(size)||size<3||size>1024||bed?.length!==size*size||
     !Number.isFinite(step)||step<.01||step>100000||!Number.isFinite(rain)||rain<0||rain>100)
    throw new RangeError('Invalid surface runoff parameters');
  const count=size*size;
  const water=new Float64Array(count),silt=new Float64Array(count);
  const pending=new Uint8Array(count),queue=new Uint32Array(count);
  const delta=[1,size+1,size,size-1,-1,-size-1,-size,1-size];
  const slopes=new Float64Array(8);
  let end=0,land=0,absorbed=0,ponded=0,outflow=0,eroded=0,settled=0,exported=0;
  // Strictly downhill fluxes form a DAG. Count tributaries once, then
  // visit every cell exactly once after the last upstream contribution.
  // Ocean, lake and perimeter cells are open outlets, never periodic.
  for(let z=1;z<size-1;z++)for(let x=1;x<size-1;x++){
    const k=x+z*size,h=bed[k];
    if(h<=0)continue;
    for(let d=0;d<8;d++)if(h>bed[k+delta[d]])pending[k+delta[d]]++;
  }
  for(let k=0;k<count;k++){
    if(!Number.isFinite(bed[k])||Math.abs(bed[k])>1e6)throw new RangeError('Invalid runoff elevation');
    if(!pending[k]&&bed[k]>0)queue[end++]=k;
  }
  for(let i=0;i<end;i++){
    const k=queue[i],h=bed[k];
    if(h<=0||k<size||k>=count-size||k%size===0||k%size===size-1){
      outflow+=water[k];
      exported+=silt[k];
      water[k]=silt[k]=0;
      continue;
    }
    land++;
    let total=0,gradient=0;
    for(let d=0;d<8;d++){
      const drop=h-bed[k+delta[d]];
      const slope=Math.max(0,drop)*(d%2?Math.SQRT1_2:1)/step;
      // Multiple flow directions: split by squared grade, accounting
      // for the longer diagonal. A divide can supply several gullies.
      slopes[d]=slope*slope;
      total+=slopes[d];
      gradient+=slopes[d]*slope;
    }
    // Initial interception and infiltration over the reach, limited
    // by the pore volume of the upper soil layer. Store absorbed depth.
    const available=water[k]+rain;
    water[k]=Math.min(available,.021,.003+.13*available);
    absorbed+=water[k];
    const flux=available-water[k];
    if(total===0){
      // Endorheic depression: pond the excess and let all fines settle.
      ponded+=flux;
      water[k]+=flux;
      settled+=silt[k];
      continue;
    }
    // Stream-power capacity per unit water volume. Loose soil supply
    // limits entrainment to 0.15 mm per event. Losing grade drops the
    // surplus on the fan; the remainder travels with the outgoing water.
    const capacity=flux*Math.min(.002,.003*Math.max(0,gradient/total-.03));
    const pickup=Math.min(.00015,Math.max(0,capacity-silt[k]));
    const load=Math.min(capacity,silt[k]+pickup);
    eroded+=pickup;
    silt[k]=Math.max(0,silt[k]-load);
    settled+=silt[k];
    for(let d=0;d<8;d++)if(slopes[d]>0){
      const next=k+delta[d],share=slopes[d]/total;
      water[next]+=flux*share;
      silt[next]+=load*share;
      if(--pending[next]===0)queue[end++]=next;
    }
  }
  // Check in equivalent water depths before converting both sides to
  // cubic metres. Never encode a broken budget in the daylight texture.
  const rainfall=land*rain;
  if(!(Math.abs(rainfall-absorbed-ponded-outflow)<=1e-9*Math.max(1,rainfall))||
     !(Math.abs(eroded-settled-exported)<=1e-9*Math.max(1,eroded)))
    throw new RangeError('Unbalanced surface runoff');
  const area=step*step;
  return {water,silt,rainfall:rainfall*area,absorbed:absorbed*area,ponded:ponded*area,
    outflow:outflow*area,eroded:eroded*area,settled:settled*area,exported:exported*area};
}
