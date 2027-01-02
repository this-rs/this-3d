// Bulk water microphysics. SI for particles, time in seconds, temperature
// in °C. 1 kg/m² of any phase is 1 mm water equivalent at 1000 kg/m³.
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
  if(phase!=='snow'&&phase!=='hail')throw new RangeError('Expected rain, snow or hail');
  // Partly rimed aggregate (0.5–12 mm). Larger clusters trap more air.
  // Terminal speed from drag = net weight, Cd ~0.6, air 1.225 kg/m³.
  // Hail has a nearly solid core with trapped air, a smoother surface
  // and a much smaller projected area per unit mass.
  const hail=phase==='hail';
  const density=hail?870:Math.min(260,Math.max(60,210/Math.sqrt(mm)));
  const aspect=hail?.89:.55,area=Math.PI/4*(diameter/Math.cbrt(aspect))**2;
  const speed=Math.sqrt(2*9.81*(density-1.225)*volume/(1.225*(hail?.5:.6)*area));
  return {diameter,mass:density*volume,speed,aspect,density,index:1.31,absorption:iceAbsorption};
}

// Mass-weighted mean diameter of an exponential rain spectrum (4/lambda).
// For snow use a weak power-law fit for aggregation, in mm. The small
// rate floor keeps a finite tracing speed even in an empty column.
export function representative(phase,rate){
  if(!Number.isFinite(rate)||rate<0)throw new RangeError('Expected finite non-negative flux');
  const r=Math.max(.01,rate);
  const mm=phase==='rain'?Math.min(6,4/4.1*r**.21):
    phase==='hail'?Math.min(24,5+3*r**.29):Math.min(12,3*r**.15);
  return hydrometeor(phase,mm*.001);
}

// Bulk collection by a 2 mm seed. Collisions redistribute the prescribed
// mass flux among fewer particles, never introduce a second water source.
// Duration below cloud and residence in supercooled cloud are distinct.
const seed=hydrometeor('snow',.002);
const crossSection=Math.PI*(seed.diameter/Math.cbrt(seed.aspect))**2;
export function iceGrowth({rate,duration,temperature,wind=0,residence=0,
  cloudTemperature=temperature,supercooled=0,cloudDepth=0,updraft=0}){
  if(![rate,duration,wind,residence,supercooled,cloudDepth,updraft].every(x=>Number.isFinite(x)&&x>=0)
    ||!Number.isFinite(temperature)||!Number.isFinite(cloudTemperature))
    throw new RangeError('Invalid ice growth conditions');
  const concentration=rate/(3600*seed.mass*seed.speed);
  // Differential settling plus gusts. Sticky snow near thaw coalesces
  // faster than dry powder. Strong shear limits fragile arm adhesion.
  const relative=.24+.035*Math.min(wind,15);
  const sticking=(.045+.32*Math.exp(-Math.abs(temperature)/8))/(1+(wind/21)**2);
  const collisions=concentration*crossSection*relative*sticking*duration;
  const aggregation=-Math.expm1(-collisions);
  // A spherical collector intercepts droplets across its projected disk.
  // Liquid is unavailable beyond homogeneous freezing or above melting.
  const mixed=clamp((cloudTemperature+38)/10)*clamp(-cloudTemperature/5);
  const liquid=rate>0?mixed*supercooled:0;
  const caught=.45*.25*crossSection*seed.speed*residence*liquid*.001;
  const rime=-Math.expm1(-caught/seed.mass);
  // Only a deep convective core can suspend a growing compact pellet.
  // These ramps are diagnostics for a bulk scheme, not a storm forecast.
  const support=clamp((updraft-14)/10)*clamp((cloudDepth-3500)/1000);
  const hailFraction=.38*support*clamp((liquid-.48)/.54)*clamp((rime-.55)/.4);
  return {aggregation,rime,hailFraction};
}

// Local surface reservoir. Return updated stocks and transfers during dt,
// all in kg/m². slope and permeability are fractions in [0,1]. Ambient
// temperature approximates the surface temperature. No lateral inflow.
export function advanceSurface(state,fall,dt){
  if(!(dt>=0&&Number.isFinite(dt)))throw new RangeError('Invalid surface interval');
  const {liquid=0,ice=0,snow=0}=state;
  const {rain=0,snow:flakes=0,hail=0,temperature=0,netRadiation=0}=fall;
  if(![liquid,ice,snow,rain,flakes,hail].every(value=>Number.isFinite(value)&&value>=0)||
    ![temperature,netRadiation,fall.permeability??0,fall.slope??0].every(Number.isFinite))
    throw new RangeError('Invalid surface stocks or forcing');
  return surfaceBudget(state,fall,dt,{});
}

// The grid solver validates shared forcing once and reuses a single
// output object. Read all inputs before writing, so out may alias state.
export function surfaceBudget(state,fall,dt,out){
  let {liquid=0,ice=0,snow=0}=state;
  const {rain=0,snow:flakes=0,hail=0,temperature=0,netRadiation=0}=fall;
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
    ice+=hail*hours;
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
    const excess=Math.max(0,liquid-retention)*drainage;
    liquid-=excess;
    runoff+=excess;
  }
  out.liquid=liquid;
  out.ice=ice;
  out.snow=snow;
  out.input=(rain+flakes+hail)*dt/3600;
  out.evaporated=evaporated;
  out.infiltrated=infiltrated;
  out.runoff=runoff;
  out.melted=melted;
  out.frozen=frozen;
  return out;
}
