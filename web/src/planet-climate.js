// Annual equilibrium for an Earth-like planet. Directions are unit vectors
// in the solar-position frame. Elevation is in metres above sea level.
// The two stationary waves bend the convergence zone and vary the moisture
// supply along a parallel. No longitude, time of day or view enters a root.
const clamp=x=>Math.min(1,Math.max(0,x));
function ramp(a,b,x){
  const u=clamp((x-a)/(b-a));
  return u*u*(3-2*u);
}
const demand=(temperature,seasonality)=>310+41*Math.max(0,temperature)+105*seasonality;
const available=(ratio,wet,seasonality,exposure,stress)=>
  clamp(ratio*(.62+.69*wet)*(1-.34*seasonality)-.23*stress-.12*exposure);

/**
 * Mean air temperature (°C), seasonal half-range (°C), precipitation and
 * potential evapotranspiration (mm/year). Other results are fractions.
 * wet describes local water retention [0,1], exposure is the equatorward
 * component of the surface normal [-1,1], stress the eroded fraction.
 * This is a reduced climatology, not a transient weather simulation.
 */
export function planetClimate(X,Y,Z,altitude,wet=.5,exposure=0,stress=0){
  const h=Math.max(0,altitude),latitude=Math.abs(Z);
  const flow=Math.sin(5.3*X-3.1*Y+2.7*Z);
  const fetch=.59*flow+.41*Math.sin(9.7*Y+6.1*X-4.3*Z);
  const belt=Math.abs(Z+.072*flow*(1-Z*Z));
  const convection=1-ramp(.03,.39,belt);
  const subsidence=ramp(.21,.45,belt)*(1-ramp(.48,.71,belt));
  const storms=ramp(.49,.72,belt)*(1-ramp(.79,1,belt));
  // Environmental lapse rate, with a warmer, faster drying sunward face.
  const temperature=27-38*Z*Z-.0065*h+5*exposure;
  const amplitude=1+15*latitude;
  const seasonality=clamp(latitude+.39*subsidence);
  const precipitation=(790+1780*convection-608*subsidence+345*storms)*
    (1+.37*fetch)*(1-.69*ramp(.82,1,latitude));
  const evaporation=demand(temperature,seasonality);
  // Low storage and runoff limit the part of rainfall accessible during
  // the growing season. Cold limits woody growth even on saturated soil.
  const water=available(precipitation/evaporation,wet,seasonality,exposure,stress);
  const warmth=ramp(-6,24,temperature);
  const aridity=(1-ramp(.13,.64,water))*ramp(2,16,temperature);
  const tropical=ramp(17,25,temperature-amplitude)*ramp(.44,.95,water);
  const summer=temperature+amplitude;
  const woodland=ramp(5,8,summer)*(1-.99*aridity);
  const pasture=ramp(2,6,summer)*(1-.91*aridity);
  return {temperature,amplitude,seasonality,precipitation,evaporation,water,warmth,
    aridity,tropical,woodland,pasture};
}

// Map a cohort or individual identifier to a repeatable signed draw.
// Keep this independent of the order in which the stand is visited.
function variation(n){
  n=Math.imul(n^(n>>>16),0x7feb352d);
  n=Math.imul(n^(n>>>15),0x846ca68b);
  return ((n^(n>>>16))|0)/2147483648;
}

// Start with a level site's annual normal. Long waves in the planetary
// frame give each generation spatially coherent wet, cold and hot spells.
// Site neighbours share these anomalies even across the date line.
export function growthSeason(X,Y,Z,normal,wet,exposure,stress,shelter,generation){
  const {seasonality,amplitude,precipitation}=normal;
  const temperature=normal.temperature+5*exposure;
  const rain=Math.sin(6*X-3*Y+5*Z+Math.PI*variation(generation^4513));
  const cold=Math.sin(2*X+7*Y-4*Z+Math.PI*variation(generation^379));
  const heat=Math.sin(5*X+2*Y+8*Z+Math.PI*variation(generation^9989));
  const open=1-shelter;
  const minimum=temperature-amplitude-(2+3*open+2*seasonality)*(1+.7*cold);
  const maximum=temperature+amplitude+(2+3*open)*(1+.65*heat-.25*rain);
  const supply=precipitation*(1+.27*rain);
  const loss=demand(temperature,seasonality)*(1+.18*open+.025*Math.max(0,maximum-30));
  const water=available(supply/loss,wet,seasonality,exposure,stress);
  // Cold summers limit assimilation. A very cold winter or hot spell
  // reduces the surviving foliage, even on well watered ground.
  const season=ramp(-3,16,temperature+amplitude);
  const survival=(1-.52*ramp(-15,-37,minimum))*(1-.64*ramp(31,45,maximum));
  const productivity=water*season*survival*(1-.49*stress)*(1-.13*open);
  return {minimum,maximum,water,productivity,survival,generation};
}

// A persistent family component is shared by successive cohorts.
function trait(seed,generation){
  return .6*variation(seed^56383)+.4*variation(seed^Math.imul(generation,2971215073));
}

// Sapwood cross section limits the height supplied by the roots. In
// productive stands competition for light narrows the height spread.
export function treeScale({productivity,generation},seed,canopy=Infinity){
  const individual=trait(seed,generation);
  return Math.min(canopy*(1+.01*individual),(.5+.78*Math.sqrt(productivity))*(1+.055*individual));
}

// For similar body proportions, the cube root converts mass to length.
export function birdScale({productivity,survival,generation},seed,food){
  const intake=food*(.35+.65*productivity)*(.79+.21*survival);
  return Math.cbrt(.54+1.12*intake)*(1+.055*trait(seed,generation));
}

// The terrain shaders use the same equilibrium, including summer survival.
// Keep texture reads and projected coordinates out of the climate model.
export const planetClimateGLSL=/* glsl */`
struct PlanetClimate {
  float aridity;
  float tropical;
  float woodland;
  float pasture;
};
PlanetClimate planetClimate(vec3 p,float altitude,float wet,float exposure,float stress){
  float latitude=abs(p.z);
  float flow=sin(dot(p,vec3(5.3,-3.1,2.7)));
  float fetch=.59*flow+.41*sin(dot(p,vec3(6.1,9.7,-4.3)));
  float belt=abs(p.z+.072*flow*(1.-p.z*p.z));
  float convection=1.-smoothstep(.03,.39,belt);
  float subsidence=smoothstep(.21,.45,belt)*(1.-smoothstep(.48,.71,belt));
  float storms=smoothstep(.49,.72,belt)*(1.-smoothstep(.79,1.,belt));
  float temperature=27.-38.*p.z*p.z-.0065*max(0.,altitude)+5.*exposure;
  float amplitude=1.+15.*latitude;
  float seasonality=clamp(latitude+.39*subsidence,0.,1.);
  float precipitation=(790.+1780.*convection-608.*subsidence+345.*storms)*
    (1.+.37*fetch)*(1.-.69*smoothstep(.82,1.,latitude));
  float evaporation=310.+41.*max(0.,temperature)+105.*seasonality;
  float water=clamp(precipitation/evaporation*(.62+.69*wet)*(1.-.34*seasonality)
    -.23*stress-.12*exposure,0.,1.);
  float aridity=(1.-smoothstep(.13,.64,water))*smoothstep(2.,16.,temperature);
  float tropical=smoothstep(17.,25.,temperature-amplitude)*smoothstep(.44,.95,water);
  float summer=temperature+amplitude;
  return PlanetClimate(aridity,tropical,smoothstep(5.,8.,summer)*(1.-.99*aridity),
    smoothstep(2.,6.,summer)*(1.-.91*aridity));
}
`;
