// Bulk water microphysics. SI for particles, time in seconds, temperature
// in °C. 1 kg/m² of either phase is 1 mm water equivalent at 1000 kg/m³.
// The weather field prescribes fluxes in mm/h, converted at each boundary.
const clamp=x=>Math.max(0,Math.min(1,x));
const waterAbsorption=Object.freeze([.35,.055,.012]);
const iceAbsorption=Object.freeze([.32,.07,.02]);

// Diameter is volume-equivalent (including pore space for aggregates).
// aspect = height / width, so width = diameter / cbrt(aspect). Optical
// constants describe the material, not air in the pores. Absorption in
// m^-1 is representative of red, green and blue visible wavelengths.
export function hydrometeor(phase,diameter){
  if(!(diameter>0&&Number.isFinite(diameter)))throw new RangeError('Expected positive diameter in metres');
  const mm=diameter*1000,volume=Math.PI/6*diameter**3;
  if(phase==='rain'){
    // Atlas terminal speed above 0.6 mm, linear drizzle approximation
    // below it. Empirical oblateness for 0.25–6 mm drops before breakup.
    const speed=mm<.6?mm*(9.65-10.3*Math.exp(-.36))/.6:9.65-10.3*Math.exp(-.6*mm);
    const aspect=Math.max(.56,Math.min(1,1.03-.062*mm));
    return {diameter,mass:1000*volume,speed,aspect,density:1000,index:1.333,absorption:waterAbsorption};
  }
  if(phase!=='snow')throw new RangeError('Expected rain or snow');
  // Partly rimed aggregate (0.5–12 mm). Larger clusters trap more air.
  // Terminal speed from drag = net weight, Cd ~0.6, air 1.225 kg/m³.
  const density=Math.min(260,Math.max(60,210/Math.sqrt(mm)));
  const aspect=.55,area=Math.PI/4*(diameter/Math.cbrt(aspect))**2;
  const speed=Math.sqrt(2*9.81*(density-1.225)*volume/(1.225*.6*area));
  return {diameter,mass:density*volume,speed,aspect,density,index:1.31,absorption:iceAbsorption};
}

// Mass-weighted mean diameter of an exponential rain spectrum (4/lambda).
// For snow use a weak power-law fit for aggregation, in mm. The small
// rate floor keeps a finite tracing speed even in an empty column.
export function representative(phase,rate){
  if(!Number.isFinite(rate)||rate<0)throw new RangeError('Expected finite non-negative flux');
  const r=Math.max(.01,rate);
  const mm=phase==='rain'?Math.min(6,4/4.1*r**.21):Math.min(12,3*r**.15);
  return hydrometeor(phase,mm*.001);
}

// Local surface reservoir. Return updated stocks and transfers during dt,
// all in kg/m². slope and permeability are fractions in [0,1]. Ambient
// temperature approximates the surface temperature. No lateral inflow.
export function advanceSurface(state,fall,dt){
  if(!(dt>=0&&Number.isFinite(dt)))throw new RangeError('Invalid surface interval');
  let {liquid=0,ice=0,snow=0}=state;
  const {rain=0,snow:flakes=0,temperature=0,netRadiation=0}=fall;
  if(![liquid,ice,snow,rain,flakes].every(value=>Number.isFinite(value)&&value>=0)||
    ![temperature,netRadiation,fall.permeability??0,fall.slope??0].every(Number.isFinite))
    throw new RangeError('Invalid surface stocks or forcing');
  const slope=clamp(fall.slope??0),permeability=clamp(fall.permeability??.5);
  const steps=Math.ceil(dt/10),seconds=dt/Math.max(1,steps),hours=seconds/3600;
  let evaporated=0,infiltrated=0,runoff=0,melted=0,frozen=0;
  // Effective turbulent heat transfer 12 W/(m² K), latent heat of fusion
  // 334 kJ/kg. Incoming rain exchanges sensible heat with the snowpack.
  // Net radiative flux at the melting surface is signed, in W/m².
  const heat=(temperature*(12*seconds+rain*hours*4180)+netRadiation*seconds)/334000;
  const retention=.05+.95*(1-slope)**2;
  const drainage=-Math.expm1(-seconds*(1+12*slope)/90);
  for(let i=0;i<steps;i++){
    liquid+=rain*hours;
    snow+=flakes*hours;
    if(heat>0){
      const meltSnow=Math.min(snow,heat),meltIce=Math.min(ice,heat-meltSnow);
      snow-=meltSnow;
      ice-=meltIce;
      liquid+=meltSnow+meltIce;
      melted+=meltSnow+meltIce;
    }else{
      const freeze=Math.min(liquid,-heat);
      liquid-=freeze;
      ice+=freeze;
      frozen+=freeze;
    }
    // Potential evaporation (mm/h) falls in humid, rainy air. Infiltration
    // up to 6 mm/h on permeable ground, attenuated by an ice seal.
    const vapour=Math.min(liquid,hours*(.04+.012*Math.max(0,temperature))/(1+rain));
    liquid-=vapour;
    evaporated+=vapour;
    const soaked=Math.min(liquid,hours*6*permeability*Math.exp(-4*ice));
    liquid-=soaked;
    infiltrated+=soaked;
    const out=Math.max(0,liquid-retention)*drainage;
    liquid-=out;
    runoff+=out;
  }
  return {liquid,ice,snow,input:(rain+flakes)*dt/3600,evaporated,infiltrated,runoff,melted,frozen};
}
