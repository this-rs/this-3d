import {districtSite} from './district-site.js';
import {floodplain} from '../../presentation/alluvial-valley.js';
import {planetKernel} from './planet-kernel.js';
import {selectRings,smooth} from '../../presentation/planet-rings.js';
import {radius} from './planet-cell.js';

// The same regional stream seeds the forest and the wind spectrum.
export function habitatSeed(origin){
  if(origin.home)return 0;
  const [x,y,z]=origin.basis.slice(3,6),dm=k=>Math.round(k*radius*10);
  const seed=Math.imul(dm(x),73856093)^Math.imul(dm(y),19349663)^Math.imul(dm(z),83492791);
  return Math.imul(seed^(seed>>>16),2246822507)||1;
}

export const duration=22; // seconds
export const fov=54; // vertical degrees in landscape
// The whole planet stays in frame in portrait. On the widest screens the
// field ends at 105 degrees across: a flat picture of more pulls whatever
// is near its sides out to twice its width.
export function fieldOfView(aspect){
  const half=Math.tan(fov*Math.PI/360);
  return 360/Math.PI*Math.atan(aspect<.85?half*.85/aspect:Math.min(half,Math.tan(52.5*Math.PI/180)/aspect));
}
export {radius};
export const cloudFloor=3150;
export const eyeHeight = 1.7;
export const orbitHeight = 13500000;
export const grid = {half:48,levels:24,minStep:1/32,radius};

// A parent triangle can lie entirely underwater while its children form
// a headland. Resolve the waterline before that triangle fills a pixel.
// Four extra octaves at most, using the existing stitched annuli. Keep
// the normal walking budget inside the 24 m patch at the home site and
// release the extra rings gradually as the inlet recedes.
export function selectTerrain(clearance,focal){
  if(!(clearance>0&&focal>0))throw new RangeError('Expected positive viewing scales');
  const metres=clearance/focal;
  // Keep the regional snowline resolved through the middle of the
  // descent. Release the extra two octaves progressively, before the
  // full globe is visible. Neither end of the flight pays for them.
  const scale=Math.log2(metres/16);
  const octaves=2*smooth(scale/4)+2*smooth((scale-4)/5);
  const shoreStep=metres*.75*2**octaves;
  const spacing=Math.min(12*metres,Math.max(24/grid.half,shoreStep));
  // Pass the exact target spacing. Multiplying back by the focal length
  // can otherwise toggle the index buffer on the half-metre plateau.
  return selectRings(grid.levels,grid.minStep,spacing,1,1);
}

// An approach with a fixed focal length. Integrating a trapezoid with
// eased shoulders in log altitude keeps magnification steady in mid-flight.
const shoulder=.115;
export function flightClearance(t) {
  if (!Number.isFinite(t) || t<0 || t>1) throw new RangeError('Expected progress between 0 and 1');
  const u = Math.min(t,1-t);
  const x = u/shoulder;
  const area = (u<shoulder ? shoulder*x*x*x*(1-.5*x) : u-.5*shoulder)/(1-shoulder);
  const q = t<.5 ? area : 1-area;
  return eyeHeight*(orbitHeight/eyeHeight)**(1-q);
}

export function route(t,landing=0) {
  const clearance=flightClearance(t);
  // The axis stays over the landing column through the entire weather
  // layer. Any lateral drift or automatic pan here sweeps kilometres
  // across a nearby bank. Ease into the approach only below the layer.
  // Delay rotation above high terrain. If the summit itself is
  // inside the weather, retain enough flight to reach an upright pose.
  const floor=Math.max(1,cloudFloor-landing);
  const reach=shoulder*.5+(1-shoulder)*Math.log(orbitHeight/floor)/Math.log(orbitHeight/eyeHeight);
  const exit=Math.max(.532,Math.min(.61,reach)), span=.95-exit, ramp=.071;
  const phase=Math.min(span,Math.max(0,t-exit));
  const edge=Math.min(phase,span-phase);
  const rot=(edge<ramp ? edge*edge/(2*ramp) : edge-ramp*.5)/(span-ramp);
  const tilt = 90-84*(phase<span*.5 ? rot : 1-rot);
  const approach = 1.15*(clearance-eyeHeight)/(1+clearance/880)*smooth(phase/.123);
  // clearance controls detail relative to the landing site. The display
  // reports the actual height over the terrain directly under the camera.
  const y=ground+clearance+.20*approach;
  const aboveGround=y-Math.max(0,elevation(0,approach));
  const yaw=0;
  return {clearance,approach,y,aboveGround,pitch:-tilt*Math.PI/180,yaw};
}

// Stable lattice in metres. Sample the same function at shared grid points,
// on the ground, and at the feet of each tree. No altitude-dependent seed.
function value(i,j) {
  let k=Math.imul(i,1597334677)^Math.imul(j,3812015801);
  k=Math.imul(k^(k>>>16),2246822507);
  k=Math.imul(k^(k>>>13),3266489909);
  return ((k^(k>>>16))>>>0)/2147483648-1;
}
const mix = (a,b,t)=>a+(b-a)*t;
export function noise(x,z) {
  const i=Math.floor(x), j=Math.floor(z);
  const a=smooth(x-i), b=smooth(z-j);
  return mix(mix(value(i,j),value(i+1,j),a),mix(value(i,j+1),value(i+1,j+1),a),b);
}
export function range(x,z,bands) {
  let sum=0, amplitude=1;
  for(let i=0;i<bands;i++) {
    sum+=amplitude*(.50-Math.abs(noise(x,z)));
    const u=x;
    x=1.79*u-1.09*z+3.2;
    z=1.09*u+1.79*z-11.3;
    amplitude*=.507;
  }
  return sum;
}

// A sharp absolute value at every octave superimposes knife edges,
// especially where several folds meet. Give each divide a finite crown.
// Keep narrow rock channels on the flanks without amplifying their slope
// at each finer scale. Both the mesh and the collision field use it.
function massif(x,z) {
  let sum=0,amplitude=1;
  for(let i=0;i<10;i++){
    const n=noise(x,z);
    const crown=.135/(1+.24*i);
    sum+=amplitude*(.50+crown*.27-Math.sqrt(n*n+crown*crown));
    const u=x;
    x=1.79*u-1.09*z+3.2;
    z=1.09*u+1.79*z-11.3;
    amplitude*=.458;
  }
  return sum;
}

export function elevation(x,z) {
  if(planetKernel)return planetKernel.planet_elevation(x,z);
  const r=Math.sqrt(x*x+z*z);
  const scale=1+.44*noise(x/19600-23,z/22000)+.23*noise(z/7000,x/8900);
  const perimeter=Math.sqrt(.61*x*x+1.24*z*z)/scale;
  let region=0;
  if(perimeter>16000) {
    const a=x/1400000+3.53,b=z/1400000-1.84;
    const c=a+.32*noise(1.7*a,b),d=b+.41*noise(2*b,a);
    const continent=noise(c,d)+.47*noise(2.6*d,2.6*c)+.24*noise(7*c,7*d)
        +.12*noise(d*17,c*17)+.055*noise(39*c,39*d)-.11;
    region=3400*continent+1100*range(x/138000+12,z/138000-7,6)-290;
    const shelf=390+760*noise(x/144000-18,z/167000+8)+310*noise(x/52000,z/43000)
        +430*range(x/24000,z/43000,6)+Math.min(700,x*.005+z*.007);
    region=mix(shelf,region,smooth((r-63000)/470000));
    if(perimeter>=76000) return region;
  }
  // An inlet leads to a chain of folded peaks. Two spurs flank the water.
  const a=x/2650, b=z/2650;
  const ridge=massif(a+.28*noise(2*b,a)+.063*noise(a*6,b*5)+6.71,
    b+.21*noise(a,2*b)+.064*noise(b*4,a*5)-3.4);
  const spines=range(a*.33-3,b*.43+7,7);
  const inlet=Math.abs(x+220*Math.sin(z*.0017)+.09*z) + 360*noise(2*a+12,b*2+9);
  const wall=Math.max(inlet-820,-z-3550,z-1120);
  const cirque=Math.max(-370,Math.min(930,wall*.52))+1450*ridge-550+680*spines;
  const water=Math.max(-220,Math.min(-16,wall*.23));
  const mountains=mix(water,cirque,smooth((wall+490)/1250));
  const valley=mix(mountains,region,smooth((perimeter-16000)/60000));
  if(r>=1350) return valley;
  const rise=4.1+.19*z+.022*x+.018*r;
  const broad=.13*noise(x*.012+14,z*.018-17);
  const bank=rise+Math.min(r,300)*(broad
      +.052*noise(x*.048-31,z*.05+6)+.016*noise(x*.13,z*.14+4));
  let shore=bank;
  if(r>54&&bank>5&&bank<180){
    // On dry uplands, short undulations carry less energy than the
    // main folds. Rotate the folds across the valley and displace the
    // drainage divides, keeping the lake bed and floodplain untouched.
    const u=.867*x-.498*z,v=.498*x+.867*z;
    const bend=noise(.009*u-7,.011*v+13);
    const spur=noise(.014*u+.37*bend+3,.009*v-.23*bend-8);
    const run=noise(.029*x+.018*z+.49*spur,.024*z-.014*x-.31*bend);
    const ribs=noise(.064*v+.18*run,.058*u-.27*spur);
    const mound=rise+Math.min(r,280)*(.093*spur+.042*bend+.023*run)+1.08*ribs;
    // Bound the entire envelope of the two short bands before blending.
    // Using their instantaneous height to drive the blend amplifies the
    // gradient at a trough. The low pass has no such feedback.
    const mean=rise+Math.min(r,300)*broad;
    const spread=.068*Math.min(r,300);
    const dry=smooth((r-54)/112)*smooth((Math.min(mean-spread,mound)-5)/28)
        *(1-smooth((Math.max(mean+spread,mound)-138)/42));
    shore=mix(bank,mound,dry);
  }
  const grit=.14*noise(x*.42+8,z*.37-9)+.038*noise(z*1.65,x*1.45)+.011*noise(x*5.7,z*6.8);
  return floodplain(x,z,mix(shore+grit,valley,smooth((r-280)/1070)),noise);
}

const ground=elevation(0,0);

// One meandering centreline for the material, meadow and footpath.
export function trailDistance(x,z) {
  const bend=.05*z+.67*Math.sin(.22*z)+.27*Math.sin(.56*z+.23)+.08*Math.sin(1.34*z);
  // A worn turnout at the head of the avenue. All meadow, material and
  // footing queries use the same centreline and widening.
  const approach=districtSite?smooth((z-9)/20):0;
  return Math.abs(x+bend*(1-approach))/(1+1.6*approach*approach);
}
