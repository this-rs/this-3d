import {hailJourney} from '../../src/hail.js';
import {iceGrowth,representative} from '../../src/hydrometeors.js';
import {planetClimate} from '../../src/planet-climate.js';
import {radius} from './site.js';
import {flatSnow,snowlineLift} from './biome.js';
import {smooth} from '../../presentation/planet-rings.js';

// The cloud integrator returns metres of equivalent dense cloud. Assume
// 1.4 g water per m³ at full density and a 300 s conversion time. Cloud
// storage below the onset remains suspended. The prescribed field is
// replenished externally, so this is a diagnostic budget per column.
const onset=1230;
export function fallout(condensate){
  const excess=Math.max(0,condensate-onset);
  const available=.0014*excess*3600/300; // kg/m²/h, or mm/h
  return Math.min(available,28*(-Math.expm1(-excess*excess/1450000)));
}

const noGrowth={aggregation:0,rime:0,hailFraction:0};
const noHail={depth:0,emitted:0,evaporated:0,hailFraction:0};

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
  const temperature=.0065*(freezing-altitude);
  const ice=smooth(.5-temperature/(360*.0065));
  const melt=Math.max(0,freezing-altitude);
  let lag;
  function trace(base,rate){
    const height=Math.max(0,base-altitude),liquid=Math.min(melt,height);
    lag=(height-liquid)/representative('snow',rate).speed+liquid/representative('rain',rate).speed;
    const wind=field.column(X,Y,Z,seconds-.5*lag).wind;
    const travel=.72*lag;
    return field.column(X-travel*wind[0],Y-travel*wind[1],Z-travel*wind[2],seconds-lag);
  }
  const estimate=trace(5300,18);
  const base=5300+smooth(estimate.condensate/1000)*((estimate.base??5300)-5300);
  // Blend toward the predictor in sparse clouds to avoid long
  // backtraces using the speed of drizzle when there is no source.
  const predicted=fallout(estimate.condensate);
  const source=trace(base,18+(predicted-18)*smooth(predicted/12));
  const dry=planetClimate(basis[3],basis[4],basis[5],altitude).aridity;
  const deficit=1-smooth(local.condensate/1500);
  const [u,v,w]=local.wind;

  // Partition each source at emission, before transport or virga.
  // Evaluating both trajectories in a uniform storm must recover
  // precisely one column of condensate, even in a dry boundary layer.
  function parcel(cell){
    const depth=Math.max(0,(cell.base??altitude)-altitude);
    const emitted=fallout(cell.condensate)*smooth(depth/360);
    const lost=.00046*depth*deficit+.004*dry*Math.min(depth,melt)*(.25+.75*deficit);
    const evaporated=Math.min(emitted,lost);
    const cloudDepth=cell.top==null||cell.base==null?0:Math.max(0,cell.top-cell.base);
    const updraft=Math.max(0,cell.updraft??0);
    const cloudTemperature=temperature-.0065*depth;
    // Only the lower mixed-phase part of a tower can supply droplets.
    const mixedDepth=Math.min(cloudDepth,Math.max(0,(cloudTemperature+38)/.0065));
    const supercooled=cell.supercooled??(cloudDepth>0?1.4*Math.min(1,cell.condensate/cloudDepth)
      *smooth(-cloudTemperature/5)*smooth((cloudTemperature+38)/13)*(.18+.82*smooth(updraft/22)):0);
    const cold=Math.max(0,depth-melt);
    const {aggregation,rime,hailFraction}=emitted===0?noGrowth:iceGrowth({
      rate:emitted,duration:cold/representative('snow',emitted).speed,
      temperature:Math.min(0,temperature)-.0065*.5*cold,wind:.26*Math.hypot(u,v,w),
      residence:mixedDepth/8*(1+updraft/14),cloudTemperature,supercooled,updraft,cloudDepth});
    // Bulk riming only supplies an upper bound on diverted mass. A
    // graupel embryo must actually reach hail size before cloud exit.
    const column=hailFraction>0?{base:cell.base,top:cell.top,updraft,supercooled,freezing,altitude}:null;
    const stone=column&&hailJourney(column);
    return {depth,emitted,evaporated,hailFraction:stone?.formed?hailFraction:0,
      aggregation,rime,supercooled,cloudDepth,updraft,column,stone};
  }
  const slow=parcel(source);
  // A stone spends only a few minutes below cloud. Approximate wind by
  // the local vector for this shorter path. Always probe the fast path,
  // even when the earlier slow source and the current sky are dry.
  let hailLag=Math.max(0,5300-altitude)/representative('hail',5).speed;
  function hailSource(){
    const drift=.72*hailLag;
    return field.column(X-drift*u,Y-drift*v,Z-drift*w,seconds-hailLag);
  }
  let tower=hailSource(),fast=noHail;
  if(tower.condensate>onset&&tower.base!=null){
    const first=tower.updraft>0?parcel(tower):noHail;
    const rate=first.emitted*first.hailFraction;
    // Keep an almost empty predictor from chasing a vanishingly small
    // pellet population across a moving storm edge.
    hailLag=first.stone?.formed?first.stone.ground.time-first.stone.release.time:
      Math.max(0,tower.base-altitude)/representative('hail',5+(rate-5)*smooth(rate/5)).speed;
    tower=hailSource();
    if(tower.updraft>0)fast=parcel(tower);
    if(fast.stone?.formed)hailLag=fast.stone.ground.time-fast.stone.release.time;
  }
  const retained=1-slow.hailFraction;
  const emitted=slow.emitted*retained+fast.emitted*fast.hailFraction;
  const evaporated=slow.evaporated*retained+fast.evaporated*fast.hailFraction;
  const residual=(slow.emitted-slow.evaporated)*retained;
  const pellets=(fast.emitted-fast.evaporated)*fast.hailFraction;
  // The attached liquid travels with the core. Only shed water and
  // fully melted stones enter the rain flux. No collection below base.
  const body=fast.stone?.ground,exit=fast.stone?.release;
  const hail=pellets>0&&body?.ice>0?pellets*Math.min(1,(body.ice+body.water)/(exit.ice+exit.water)):0;
  const hailBody=hail>0?body:null,hailColumn=hail>0?fast.column:null;
  const snow=residual*ice,rain=residual*(1-ice)+(pellets-hail);
  const {aggregation,rime}=slow;
  const {supercooled,cloudDepth,updraft}=hail>0?fast:slow;
  const cloudBase=source.base??(hail>0?tower.base:null);
  return {rain,snow,hail,aggregation,rime,supercooled,cloudDepth,updraft,
    hailBody,hailColumn,hailSpeed:hailBody?.speed??representative('hail',hail).speed,base:cloudBase,cloudCover:1-deficit,temperature,emitted,evaporated,lag,hailLag,
    rainSpeed:representative('rain',rain).speed,snowSpeed:representative('snow',snow).speed,
    east:.26*(u*basis[0]+v*basis[1]+w*basis[2]),
    south:.26*(u*basis[6]+v*basis[7]+w*basis[8])};
}

// Optical extinction per metre, rates in mm/h of liquid equivalent.
// For an exponential drop spectrum N(D)=8000 exp(-4.1 R^-.21 D)
// with D in mm, integrate twice the projected area (extinction
// efficiency ~2). Porous, slow aggregates occult more area per unit
// flux. The snow fit is a bulk approximation, not a flake habit model.
export function precipitationExtinction(rain,snow,hail=0,hailBody){
  // Qext approximately 2, projected disk area per mass in the air.
  let pellets=0;
  if(hail>0){
    const h=hailBody??representative('hail',hail);
    pellets=3*hail/(3600*h.speed*h.density*h.diameter*(h.aspect??1)**(2/3));
  }
  return .000365*rain**.63+.0021*snow**.72+pellets;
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
      showers[i]=precipitationExtinction(cell.rain,cell.snow,cell.hail,cell.hailBody);
      if(i===4)centre=cell;
    }
    return centre;
  }};
}

// A random lattice offset per tick keeps the nearest packet inside
// the fine patch. Crossing an edge swaps one world site for another,
// without dragging the entire shower along with the camera.
export const impactFrequency=128,impactSpan=1.2;
export function impactGrid(tick,x,z){
  let seed=Math.imul(tick,0x9e3779b1);
  seed=Math.imul(seed^(seed>>>16),0x21f0aaad);
  seed=Math.imul(seed^(seed>>>15),0x735a2d97);
  seed^=seed>>>15;
  const u=(seed&65535)/65536-.5,v=(seed>>>16)/65536-.5;
  return {u,v,i:Math.round(x/impactSpan-u),j:Math.round(z/impactSpan-v)};
}

// Group collisions on a fixed clock over the lake solver's 1.5 m fine
// patch. Each packet receives the vertical momentum of all water (liquid
// and ice) crossing its area during one tick. Only the impulse drives
// short waves, the open lake's mean water level remains prescribed.
export function rainImpacts(wake,floor,x,z,elapsed,from,to,rain,snow=0,hail=0,hailBody){
  if(!(rain+snow+hail>0&&to>from&&to-from<=.5))return;
  const frequency=impactFrequency,area=impactSpan**2;
  const momentum=rain*representative('rain',rain).speed+snow*representative('snow',snow).speed+
    hail*(hailBody?.speed??representative('hail',hail).speed);
  const impulse=momentum*area/(3600*frequency);
  for(let i=Math.floor(from*frequency)+1;i<=to*frequency;i++){
    const cell=impactGrid(i,x,z);
    const px=impactSpan*(cell.i+cell.u),pz=impactSpan*(cell.j+cell.v);
    if(floor(px,pz)<0)wake.impact(px,pz,elapsed,.1*impulse,impulse);
  }
}
