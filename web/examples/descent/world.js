import {districtSite,districtHeight} from './district-site.js';
import {planetKernel} from './planet-kernel.js';
import {radius as R,elevation,noise,range} from './site.js';
import {smooth} from '../../presentation/planet-rings.js';

const rad=Math.PI/180;
// Coordinates are geographic, in degrees. The observer works in a tangent
// frame (east, up, south). Never upload planetary offsets as float metres
// alongside the centimetre coordinates used for walking and contacts.
export function worldFrame(lat=0,lon=0,generation=0){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)
    throw new RangeError('Invalid landing coordinates');
  if(!Number.isInteger(generation)||generation<0||generation>0xffffffff)
    throw new RangeError('Invalid ecological generation');
  const a=lat*rad,b=lon*rad;
  const c=Math.cos(a),s=Math.sin(a),u=Math.sin(b),v=Math.cos(b);
  const east=[v,-u,0],up=[u*c,v*c,-s],south=[u*s,v*s,c];
  const home=!lat&&!lon;
  const seed=home?0:(Math.imul(Math.round(1000*lat),73856093)^Math.imul(Math.round(1000*lon),19349663))||1;
  function location(x,y,z){
    const X=x*v+y*up[0]+z*south[0],Y=-x*u+y*up[1]+z*south[1],Z=-y*s+z*c;
    return {lat:Math.atan2(-Z,Math.hypot(X,Y))/rad,lon:Math.atan2(X,Y)/rad};
  }
  // Inverse stereographic map into the same unit direction as orbit.
  function sample(x,z,coarse){
    if(planetKernel)return planetKernel.planet_sample(x,z,c,s,u,v,Number(coarse));
    const d=(x*x+z*z)/(4*R*R),k=1/(R*(1+d)),h=R*(1-d);
    return globalHeight(k*(x*v+h*up[0]+z*south[0]),k*(-x*u+h*up[1]+z*south[1]),k*(z*c-h*s),coarse);
  }
  const terrain=home&&districtSite?(x,z,coarse)=>districtHeight(x,z,sample(x,z,coarse)):sample;
  return {lat,lon,home,seed,generation,basis:[...east,...up,...south],location,
    height:(x,z)=>terrain(x,z,false),relief:(x,z)=>terrain(x,z,true)};
}

// The input is a unit vector in the global frame, not longitude and
// latitude. Two overlapping maps avoid a pole singularity. Their blend
// and every erosion scale depend on the direction, never on the camera.
export function globalHeight(X,Y,Z,coarse=false){
  if(planetKernel)return planetKernel.planet_height(X,Y,Z,coarse==='orbit'?2:Number(coarse));
  const blend=smooth((.16-Y)/.32);
  if(blend>0&&blend<1&&coarse!=='orbit'){
    // Both charts are far outside the inlet here. One chart can put
    // a mountain over the other's continental shelf. Reserve the full
    // lower envelope of folds and rock before changing either profile.
    const f=2*R/(1+Y),g=2*R/(1-Y);
    const ax=X*f,az=Z*f,bx=23871921-X*g,bz=19143832+Z*g;
    const a=elevation(ax,az),b=elevation(bx,bz);
    // Ocean, foothills and the deepest possible glacial bed respectively.
    // The latter starts at 15% of the summit envelope (.15 * .79).
    const lowA=Math.min(a-170,.25*a-250,.118*a-113);
    const lowB=Math.min(b-170,.25*b-250,.118*b-113);
    const inland=smooth((lowA+(lowB-lowA)*blend)/64);
    const p=drainage(ax,az,a,coarse,Math.abs(Z),inland);
    const q=drainage(bx,bz,b,coarse,Math.abs(Z),inland);
    return p+(q-p)*blend;
  }
  let front=0,back=0;
  if(blend<1){
    const f=2*R/(1+Y);
    front=region(X*f,Z*f,coarse,true,Math.abs(Z));
  }
  if(blend>0){
    const f=2*R/(1-Y);
    back=region(23871921-X*f,19143832+Z*f,coarse,false,Math.abs(Z));
  }
  return front+(back-front)*blend;
}

function region(x,z,coarse,front,latitude){
  const base=elevation(x,z);
  // A square transition creates a slope discontinuity on both
  // diagonals. Enclose the original inlet and all four 4.6 km corners,
  // then follow a gently irregular watershed out to the global folds.
  const r2=x*x+z*z;
  if(!front||r2>=50000*50000)return drainage(x,z,base,coarse,latitude);
  if(r2<=6510*6510)return base;
  const local=4600+(Math.sqrt(r2)-6510)*(1.05+.095*noise((x+.4*z)/12400,(z-.4*x)/9580));
  if(local<41000){
    const strength=48+96*smooth((base-24)/1160);
    const detail=strength*range(x/3581+7,z/3581-19,9)+2.7*noise(x/26,z/31);
    const familiar=base+smooth((local-4600)/17500)*(detail+(coarse?0:grain(x,z)));
    if(local<=22100)return familiar;
    return familiar+(drainage(x,z,base,coarse,latitude)-familiar)*smooth((local-22100)/18900);
  }
  return drainage(x,z,base,coarse,latitude);
}

function grain(x,z){
  return .36*noise(x/4,z/5)+.095*noise(x*.42,z*.37)
    +.027*noise(z*1.65,x*1.45)+.008*noise(x*5.7,z*6.8);
}

function drainage(x,z,base,coarse,latitude,inland=1){
  // A broad fold separates massifs. Tributaries converge on its valley
  // floor and smaller gullies run down the sides of each tributary.
  const a=(.843*x+.53*z)/8954+13.8,b=(.53*x-.85*z)/11660-9.5;
  const alpine=smooth((base-150)/1200);
  const summit=.79*base+80;
  if(coarse==='orbit'){
    // Keep only continental heights and the long-wavelength fold.
    if(!alpine)return base;
    const flank=smooth(Math.abs(noise(a,b))/.42);
    return base+alpine*(summit*(.33+.63*flank)-base);
  }
  const climate=noise(a*.28,b*.23);
  const side=noise(a*2.1+b*.73,b*2.61-a*.85);
  const minor=noise(a*5.31-b*1.1,b*5.7+a*2.1);
  const main=noise(a+.10*side+.012*minor,b+.12*side+.018*minor);
  const stem=Math.abs(main),branch=Math.abs(side),gully=Math.abs(minor);
  const relief=stem*(.72+.28*smooth(branch*1.65));
  let flank=smooth(relief/.42);
  const ribs=.94+.06*smooth(gully/.47);
  const ridge=summit*(.33+.67*flank*ribs);
  let height=base+alpine*(ridge-base);
  let crags=1;
  if(base>1500&&inland>0){
    // Broad rock provinces resist incision differently. Glacial history
    // depends on uplift, moisture and latitude, never the current weather.
    const uplift=inland*smooth((base-1500)/1100);
    const bed=noise(a*.41-b*.32+41,b*.44+a*.21-13);
    const ice=smooth((base-1700)/2450+.82*(latitude-.4)+.44*climate-.2*bed);
    const fault=noise(1.63*a-2.37*b,1.82*b+2.21*a);
    // Change the width along the trunk. A river cuts a narrow V; ice
    // widens the floor into a trough. Both keep rising to the divide.
    const q=Math.abs(main+.037*fault+.01*minor)*(1+.12*bed+.20*side-.12*climate);
    const river=1.31*q*q/(q*q+.22*q+.006),trough=1.12*q*q/(q*q+.048);
    const wall=river+(trough-river)*ice;
    // Feeder beds climb away from the trunk. Ice overdeepens the main
    // channel, leaving hanging mouths above its floor. Smaller branching
    // ravines cut the spur between feeders and fade into the low bed.
    const feeder=side+.22*fault-.21*minor+main*(.15+.18*bed);
    const spur=minor-.29*fault+.26*side-.31*main;
    const cut=(.50-.14*ice)/(1+24*feeder*feeder);
    const chute=(.05+.02*bed)/(1+15*spur*spur);
    const bank=wall*(1-cut*(1-.37*wall)-chute);
    const floor=.275-.048*ice+.048*climate+.029*bed;
    height+=uplift*(summit*(floor+(1.05-floor)*bank)-ridge);
    flank+=uplift*(bank-flank);
    crags+=uplift*(.29*bed+.27*bank-.25*ice*(1-bank));
  }
  // A feeder rises away from its parent. In coastal lowlands channels
  // can cut through sea level, widening into basins in wetter terrain.
  let valley=0;
  if(base>-80&&base<450){
    // Let the channel meander independently of the broad glacial fold.
    const bend=.018*noise((x-.6*z)/901,(z+.6*x)/635)+.004*noise(x/127,z/106);
    // A zero contour of any one Cartesian band can close into a
    // rectangle. Deflect the thalweg across the grain and let each
    // feeder lose incision as it leaves the parent catchment.
    const fault=noise(1.63*a-2.37*b,1.82*b+2.21*a);
    const upland=smooth((base-92)/144);
    const trunk=Math.abs(main+.14*fault+bend+upland*(.13*side-.09*minor));
    const feeder=Math.abs(side-.21*minor-2*bend+.29*upland*fault);
    const channel=Math.min(trunk,feeder+.30*trunk,
      Math.abs(minor+.28*fault+3*bend)+.41*feeder+.34*trunk);
    const basin=smooth((climate+.42*side-.08)/.53);
    const flood=smooth((base+80)/80)*(1-smooth((base-170)/280));
    // Preserve drowned estuaries. Higher on the divide, a headwater
    // cannot excavate the whole column down to sea level.
    const connection=1-smooth((trunk-.04)/.41);
    valley=flood*(1-smooth((channel-.012-.056*basin)/.19))
      *(1-upland*(.86-.43*connection));
    height-=valley*Math.max(0,base+3+18*basin);
  }
  // Wind the finer ridge network around the larger valleys. Rock faces
  // gain relief towards the divides, leaving the low bed traversable.
  let u=(x+.48*z)/2950+.12*side,v=(z-.48*x)/3720+.13*minor;
  let rock=0,gain=1;
  for(let i=0;i<8;i++){
    rock+=gain*(.33-Math.abs(noise(u,v)));
    const prev=u;
    u=1.79*prev-1.09*v+3.2;
    v=1.09*prev+1.79*v-11.3;
    // Keep detail but reduce the gradient towards walking scale.
    gain*=.435;
  }
  const strength=(116+alpine*(345+140*climate))*(.36+.64*flank)*crags;
  height+=(1-.96*valley)*strength*rock;
  height+=2.7*noise(x/26,z/31);
  return height+(coarse?0:grain(x,z));
}

// Intersect the actual camera ray with the reference sphere. Coordinates
// are expressed in the current tangent frame, at any yaw and aspect ratio.
export function pickLocation(frame,origin,direction){
  const {x,y,z}=origin,Y=y+R,{x:a,y:b,z:c}=direction;
  const toward=-(x*a+Y*b+z*c);
  const d=toward*toward-(x*x+z*z+y*(y+2*R));
  if(toward<=0||d<0)return null;
  const t=toward-Math.sqrt(d);
  return frame.location(x+t*a,Y+t*b,z+t*c);
}
