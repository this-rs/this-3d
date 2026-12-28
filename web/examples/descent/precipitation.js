import {planetClimate} from '../../src/planet-climate.js';
import {radius} from './site.js';
import {flatSnow,snowlineLift} from './biome.js';
import {smooth} from '../../presentation/planet-rings.js';

// A reduced column model. Weather stores equivalent metres of condensate,
// not grams of liquid. Only the excess over cloud storage falls out.
// Use a smooth onset so crossing one cell never switches a shower on.
export function fallout(condensate){
  const excess=Math.max(0,condensate-1230);
  return 28*(1-Math.exp(-excess*excess/1450000)); // mm/h water equivalent
}

// Semi-Lagrangian backtrace from the receiver to the source. Ice first
// falls as aggregates, then melts into faster drops below the freezing
// level. The wind aloft is stronger than near the ground. Use a fixed
// predictor height for sparse/empty columns, then correct at the actual
// cloud base. Avoid snapping the origin to a single occupied height bin.
export function precipitationAt(field,basis,x,z,altitude,seconds){
  const y=radius+altitude;
  const X=x*basis[0]+y*basis[3]+z*basis[6];
  const Y=x*basis[1]+y*basis[4]+z*basis[7];
  const Z=x*basis[2]+y*basis[5]+z*basis[8];
  const local=field.column(X,Y,Z,seconds);
  const polar=flatSnow({basis},2);
  const freezing=1030+snowlineLift(basis[3],basis[4],basis[5])-1450*polar;
  // 6.5 °C/km. Allow mixed phase through the melting layer.
  const ice=smooth(.5+(altitude-freezing)/360);
  const melt=Math.max(0,freezing-altitude);
  function trace(base){
    const height=Math.max(0,base-altitude),liquid=Math.min(melt,height);
    const lag=(height-liquid)/2.45+liquid/6.5;
    const wind=field.column(X,Y,Z,seconds-.5*lag).wind;
    const travel=.72*lag;
    return field.column(X-travel*wind[0],Y-travel*wind[1],Z-travel*wind[2],seconds-lag);
  }
  const estimate=trace(5300);
  const base=5300+smooth(estimate.condensate/1000)*((estimate.base??5300)-5300);
  const source=trace(base);
  const depth=source.base===null?0:Math.max(0,source.base-altitude);
  // A dry sub-cloud column can evaporate a weak shower (virga).
  // The regional water balance supplies the background deficit.
  // Local cloud moisture partially replenishes a dry boundary layer.
  // Integrate evaporation over the warm leg of the trajectory only.
  const dry=planetClimate(basis[3],basis[4],basis[5],altitude).aridity;
  const deficit=1-smooth(local.condensate/1500);
  const lost=.00046*depth*deficit+.004*dry*Math.min(depth,melt)*(.25+.75*deficit);
  const rate=Math.max(0,fallout(source.condensate)-lost)
    *smooth(depth/360);
  const [u,v,w]=local.wind;
  return {rain:rate*(1-ice),snow:rate*ice,base:source.base,
    east:.26*(u*basis[0]+v*basis[1]+w*basis[2]),
    south:.26*(u*basis[6]+v*basis[7]+w*basis[8])};
}

// Optical extinction per metre, rates in mm/h of liquid equivalent.
// For an exponential drop spectrum N(D)=8000 exp(-4.1 R^-.21 D)
// with D in mm, integrate twice the projected area (extinction
// efficiency ~2). Porous, slow aggregates occult more area per unit
// flux. The snow fit is a bulk approximation, not a flake habit model.
export function precipitationExtinction(rain,snow){
  return .000365*rain**.63+.0021*snow**.72;
}

// The manual deposition control accelerates the snowpack only.
export const inspectionSnowRate=6;

// Bilinear survey along the incoming solar ray. Integrate with
// Simpson's rule (quadratic inside one quadrant). Allow for diffuse
// forward scattering within the cone of the incident sun.
export function beamObscuration(columns,height,sun){
  if(height<=0||sun.y<=0)return 0;
  const d=Math.min(3200,height/Math.max(.01,sun.y));
  const ax=Math.abs(sun.x)*d/3200,az=Math.abs(sun.z)*d/3200;
  const i=sun.x<0?-1:1,j=sun.z<0?-3:3;
  const a=columns[4],b=columns[4+i],c=columns[4+j],e=columns[4+i+j];
  const mean=a+.5*(ax*(b-a)+az*(c-a))+ax*az*(a-b-c+e)/3;
  return .93*(1-Math.exp(-.56*d*mean));
}

// Sample atmospheric extinction in nine neighbouring columns, in the
// tangent frame in metres. No added textures or full-screen passes.
// One sample per direction, shared by both eyes and the reflected sky.
export function precipitationChart(field,basis){
  const showers=new Float32Array(9);
  let lastX,lastZ,lastY,lastTime,centre;
  return {showers,update(x,z,y,time){
    if(lastX===x&&lastZ===z&&lastY===y&&lastTime===time)return centre;
    lastX=x;lastZ=z;lastY=y;lastTime=time;
    const h=Math.max(0,y);
    for(let i=0;i<9;i++){
      const cell=precipitationAt(field,basis,x+(i%3-1)*3200,z+(Math.floor(i/3)-1)*3200,h,time);
      showers[i]=precipitationExtinction(cell.rain,cell.snow);
      if(i===4)centre=cell;
    }
    return centre;
  }};
}

// Resolve the largest impacts in the lake solver's 1.5 m fine patch.
// A 4 mm drop at 8 m/s delivers about 0.00027 kg m/s. The aggregate
// impulse per second is limited by the actual mass flux through the
// patch. Minor drops remain unresolved. Never replay a paused shower.
export function rainImpacts(wake,floor,x,z,elapsed,from,to,mmPerHour){
  if(!(mmPerHour>0&&to>from&&to-from<=.5))return;
  const frequency=128,area=1.2*1.2;
  const flux=mmPerHour*area*8/3600;
  const impulse=Math.min(.00027,flux/frequency);
  for(let i=Math.floor(from*frequency)+1;i<=to*frequency;i++){
    let seed=Math.imul(i,0x9e3779b1);
    seed=Math.imul(seed^(seed>>>16),0x21f0aaad);
    seed=Math.imul(seed^(seed>>>15),0x735a2d97);
    seed^=seed>>>15;
    const px=x+1.2*((seed&65535)/65536-.5);
    const pz=z+1.2*((seed>>>16)/65536-.5);
    if(floor(px,pz)<0)wake.impact(px,pz,elapsed,.1*impulse,impulse);
  }
}
