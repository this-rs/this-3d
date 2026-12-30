// Nadir's calendar has no civil epoch. Day 1 starts at perigee near
// full Moon. Lengths are km for the orbit and SI for surface dynamics.
import {projectSun,solarLongitude,solarTilt,solarAtTime} from './solar-position.js';
import {overlap,solarVisibility} from './lunar-shadow.js';
import {lunarExtinction} from './light-spectrum.js';

const tau=2*Math.PI,month=29.530588853,anomalistic=27.55455;
const inclination=5.145*Math.PI/180,eccentricity=.0549;
const meanDistance=384400,earthRadius=6371,lunarRadius=1737.4;
const reference=[1,0,0,0,1,0,0,0,1];
const clamp=x=>Math.min(1,Math.max(-1,x));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

/** Geographic degrees. Columns in planet coordinates are east, up and south. */
export function observerFrame(latitude=0,longitude=0){
  if(!Number.isFinite(latitude)||Math.abs(latitude)>90||
     !Number.isFinite(longitude)||Math.abs(longitude)>180)throw new RangeError('Invalid observer coordinates');
  const a=latitude*(Math.PI/180),b=longitude*(Math.PI/180);
  const c=Math.cos(a),s=Math.sin(a),u=Math.sin(b),v=Math.cos(b);
  return [v,-u,0,u*c,v*c,-s,u*s,v*s,c];
}

function validFrame(basis){
  if(basis?.length!==9||!Array.from(basis).every(Number.isFinite))return false;
  for(let i=0;i<9;i+=3)for(let j=i;j<9;j+=3){
    const d=basis[i]*basis[j]+basis[i+1]*basis[j+1]+basis[i+2]*basis[j+2];
    if(Math.abs(d-(i===j?1:0))>1e-6)return false;
  }
  return true;
}

// Mean incident sunlight over the Moon's projected disc. Group points
// at the same distance from the shadow axis: each sees the same fraction
// of the Sun. Only a disc actually crossing the penumbra needs quadrature.
function transmission(offset,earth,sun,umbraFraction){
  if(umbraFraction===1)return 0;
  const outer=earth+sun;
  if(offset>=outer+lunarRadius)return 1;
  const start=Math.max(offset-lunarRadius,earth-sun);
  const end=Math.min(offset+lunarRadius,outer);
  const step=(end-start)/16;
  let total=0,covered=umbraFraction;
  for(let i=1;i<=16;i++){
    const r=start+step*i;
    const next=overlap(lunarRadius,r,offset);
    total+=(next-covered)*solarVisibility(r-step/2,earth,sun);
    covered=next;
  }
  return Math.max(0,Math.min(1-umbraFraction,1-covered+total));
}

// Gradient and potential of the degree-two tide. Use geocentric
// directions here: the acceleration of the planet itself cancels.
function tideAt(sun,solarKm,moon,distanceKm){
  let height=0,east=0,south=0;
  function add([x,y,z],mu,km){
    const scale=mu*(earthRadius*1000)/(km*1000)**3;
    height+=scale*(earthRadius*1000)*(3*y*y-1)/(2*9.81);
    east+=3*scale*y*x;
    south+=3*scale*y*z;
  }
  add(moon,4.9028e12,distanceKm);
  add(sun,1.3271244e20,solarKm);
  return {height,east,south};
}

/** One planetary instant, viewed from the columns east, up, south.
 * Pass the unwrapped game day so the Moon keeps moving across New Year.
 * A pre-baked solar direction can be supplied by the landscape. */
export function lunarSky(day,hour,basis=reference,solar){
  // At local midnight on day one an eastern observer still sees the
  // preceding afternoon at the reference meridian.
  const previous=day===0&&basis!==reference&&hour>=12;
  if(!Number.isFinite(day)||(!previous&&day<1)||day>Number.MAX_SAFE_INTEGER||
     !Number.isFinite(hour)||hour<0||hour>24)throw new RangeError('Invalid lunar day or hour');
  if(basis!==reference&&!validFrame(basis))
    throw new RangeError('Expected an orthonormal east, up, south basis');
  const t=day-1+hour/24,longitude=solarLongitude(1+t);
  solar??=solarAtTime(hour,day);
  if(solar.length!==3||!Array.from(solar).every(Number.isFinite)||Math.abs(Math.hypot(...solar)-1)>1e-6)
    throw new RangeError('Expected a unit solar direction');

  // Solve Kepler's equation, then rotate the orbital plane about its
  // regressing node. Most conjunctions miss the Sun by several degrees.
  const mean=tau*(t%anomalistic)/anomalistic;
  let E=mean;
  for(let i=0;i<4;i++)E-=(E-eccentricity*Math.sin(E)-mean)/(1-eccentricity*Math.cos(E));
  const anomaly=Math.atan2(Math.sqrt(1-eccentricity**2)*Math.sin(E),Math.cos(E)-eccentricity);
  const distanceKm=meanDistance*(1-eccentricity*Math.cos(E));
  const node=9.5*Math.PI/180-tau*t/(18.6*365);
  const u=solarLongitude(1)+tau*t/365+Math.PI+tau*(t%month)/month+anomaly-mean-node;
  const latitude=Math.asin(Math.sin(inclination)*Math.sin(u));
  const elongation=node+Math.atan2(Math.cos(inclination)*Math.sin(u),Math.cos(u))-longitude;
  const phase=(elongation/tau%1+1)%1;

  // Orthonormal frame at the Sun. Tilt the ecliptic tangent relative
  // to the equator and rotate both bodies with the same solar hour.
  const [x,y,z]=solar,h=Math.hypot(x,y);
  const east=h>1e-12?[y/h,-x/h,0]:[1,0,0];
  const north=h>1e-12?[x*z/h,y*z/h,-h]:[0,Math.sign(z),0];
  const slope=Math.atan2(Math.sin(solarTilt)*Math.cos(longitude),Math.cos(solarTilt));
  const along=Math.cos(latitude)*Math.cos(elongation),across=Math.cos(latitude)*Math.sin(elongation);
  const e=across*Math.cos(slope)-Math.sin(latitude)*Math.sin(slope);
  const n=across*Math.sin(slope)+Math.sin(latitude)*Math.cos(slope);
  const global=solar.map((v,i)=>v*along+east[i]*e+north[i]*n);
  const sun=projectSun(basis,solar),geocentric=projectSun(basis,global);
  const solarKm=149597870.7*(1-.0167*Math.cos(tau*(t-2)/365));
  const sunRadius=Math.asin(695700/solarKm);
  // Project the Earth's shadow cone and the solar disc to the Moon's
  // distance. A new Moon is in front of the Earth and never in its shadow.
  const projectedSun=distanceKm*695700/solarKm,projectedEarth=earthRadius*(1+distanceKm/solarKm);
  const offset=along<0?distanceKm*Math.sqrt(Math.max(0,1-along*along)):Infinity;
  const lunarEclipse=overlap(lunarRadius,projectedEarth-projectedSun,offset);
  const lunarTransmission=transmission(offset,projectedEarth,projectedSun,lunarEclipse);

  // Parallax is larger than a lunar diameter. An eclipse at one site
  // can leave the entire solar disc visible at another.
  const relative=geocentric.map((v,i)=>v*distanceKm-(i===1?earthRadius:0));
  const range=Math.hypot(...relative),moon=relative.map(v=>v/range);
  const moonRadius=Math.asin(lunarRadius/range);
  const solarEclipse=sun[1]>-sunRadius?overlap(sunRadius,moonRadius,Math.acos(clamp(dot(sun,moon)))):0;
  const fraction=(1-clamp(dot(moon,sun)))/2;
  // Integrated V-band magnitude law (Krisciunas & Schaefer, 1991).
  // Backscattering makes a quarter Moon much dimmer than half a full
  // Moon. Taper the empirical law to zero at exact conjunction.
  const alpha=Math.acos(2*fraction-1)*180/Math.PI;
  const reflected=10**(-.4*(.026*alpha+4e-9*alpha**4))*Math.min(1,fraction/.02);
  const air=lunarExtinction(moon[1]);
  const moonlight=reflected*air*(meanDistance/range)**2*(149597870.7/solarKm)**2*lunarTransmission;
  return {sun,moon,positionKm:geocentric.map(v=>v*distanceKm),phase,fraction,waxing:phase<.5,distanceKm,moonRadius,sunRadius,
    solarEclipse,lunarEclipse,lunarTransmission,moonlight,tide:tideAt(sun,solarKm,geocentric,distanceKm)};
}
