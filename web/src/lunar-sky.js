// Nadir's calendar has no civil epoch. Day 1 starts at perigee near
// full Moon. Lengths are km for the orbit and SI for surface dynamics.
import {projectSun,solarLongitude,solarTilt,solarVector} from './solar-position.js';

const tau=2*Math.PI,month=29.530588853,anomalistic=27.55455;
const inclination=5.145*Math.PI/180,eccentricity=.0549;
const meanDistance=384400,earthRadius=6371,lunarRadius=1737.4;
const reference=[1,0,0,0,1,0,0,0,1];
const clamp=x=>Math.min(1,Math.max(-1,x));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

function validFrame(basis){
  if(basis?.length!==9||!Array.from(basis).every(Number.isFinite))return false;
  for(let i=0;i<9;i+=3)for(let j=i;j<9;j+=3){
    const d=basis[i]*basis[j]+basis[i+1]*basis[j+1]+basis[i+2]*basis[j+2];
    if(Math.abs(d-(i===j?1:0))>1e-6)return false;
  }
  return true;
}

// Fraction of the target disc behind the foreground disc. Handle total,
// annular and disjoint discs before dividing by their separation.
function overlap(r,R,d){
  if(d>=r+R)return 0;
  if(d<=Math.abs(R-r))return Math.min(1,(R/r)**2);
  const x=(d*d+r*r-R*R)/(2*d),y=Math.sqrt(Math.max(0,r*r-x*x));
  const area=r*r*Math.atan2(y,x)+R*R*Math.atan2(y,d-x)-d*y;
  return Math.max(0,Math.min(1,area/(Math.PI*r*r)));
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
  if(!Number.isFinite(day)||day<1||day>Number.MAX_SAFE_INTEGER||
     !Number.isFinite(hour)||hour<0||hour>24)throw new RangeError('Invalid lunar day or hour');
  if(basis!==reference&&!validFrame(basis))
    throw new RangeError('Expected an orthonormal east, up, south basis');
  const t=day-1+hour/24,longitude=solarLongitude(1+t);
  solar??=solarVector(hour,1+t);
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
  // A finite solar disc narrows Earth's umbra with distance.
  const umbra=earthRadius-distanceKm*(695700-earthRadius)/solarKm;
  const lunarEclipse=overlap(Math.asin(lunarRadius/distanceKm),Math.asin(umbra/distanceKm),Math.acos(clamp(-along)));

  // Parallax is larger than a lunar diameter. An eclipse at one site
  // can leave the entire solar disc visible at another.
  const relative=geocentric.map((v,i)=>v*distanceKm-(i===1?earthRadius:0));
  const range=Math.hypot(...relative),moon=relative.map(v=>v/range);
  const moonRadius=Math.asin(lunarRadius/range);
  const solarEclipse=sun[1]>-sunRadius?overlap(sunRadius,moonRadius,Math.acos(clamp(dot(sun,moon)))):0;
  const fraction=(1-clamp(dot(moon,sun)))/2;
  // Lambert sphere phase integral and inverse-square falloff. The
  // horizon extinguishes the direct beam independently of the phase.
  const alpha=Math.acos(2*fraction-1);
  const reflected=Math.max(0,(Math.sin(alpha)+(Math.PI-alpha)*Math.cos(alpha))/Math.PI);
  const air=moon[1]>0?Math.exp(-.14*(1/moon[1]-1)):0;
  const moonlight=reflected*air*(meanDistance/range)**2*(1-lunarEclipse);
  return {sun,moon,positionKm:geocentric.map(v=>v*distanceKm),phase,fraction,waxing:phase<.5,distanceKm,moonRadius,sunRadius,
    solarEclipse,lunarEclipse,moonlight,tide:tideAt(sun,solarKm,geocentric,distanceKm)};
}
