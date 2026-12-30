import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {equatorialFrame,planets,stars} from '@this-rs/3d/celestial';
import {stellarColor} from '@this-rs/3d/light-spectrum';
import {observerFrame} from '@this-rs/3d/lunar-sky';
import {solarAtTime,solarLongitude,solarTilt,projectSun} from '../src/solar-position.js';

const rad=Math.PI/180;
const close=(a,b,tolerance=1e-12)=>ok(Math.abs(a-b)<tolerance,a+' vs '+b);
const project=(m,[x,y,z])=>[0,1,2].map(i=>m[i]*x+m[i+3]*y+m[i+6]*z);
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const angle=(a,b)=>2*Math.asin(distance(a,b)/2)/rad;
const xyz=(ra,dec)=>[Math.cos(ra*rad)*Math.cos(dec*rad),Math.sin(ra*rad)*Math.cos(dec*rad),Math.sin(dec*rad)];

test('the HYG subset preserves positions, colours, names and the magnitude cut',()=>{
  equal(stars.length,8834);
  equal(stars.filter(s=>s.name).length,358);
  for(const [i,s] of stars.entries()){
    if(i)ok(s.magnitude>=stars[i-1].magnitude);
    ok(s.magnitude<6.5);
    close(Math.hypot(...s.direction),1);
    equal(Math.max(...s.color),1);
    ok(Math.min(...s.color)>=0);
  }
  equal(stars[0].name,'Sirius');
  for(const [name,raHours,dec,mag] of [
    ['Sirius',6.752481,-16.716116,-1.44],['Polaris',2.52975,89.264109,1.97],
    ['Achernar',1.628556,-57.236757,.45],['Vega',18.61564,38.783692,.03],
  ]){
    const s=stars.find(star=>star.name===name);
    equal(s.magnitude,mag);
    ok(angle(s.direction,xyz(raHours*15,dec))<.0031);
  }
  const blue=stars.find(s=>s.name==='Rigel'),red=stars.find(s=>s.name==='Betelgeuse');
  ok(blue.color[2]>blue.color[0]&&red.color[0]>red.color[2]);
  for(const index of [-.5,0,.65,1.7,4]){
    const tint=stellarColor(index);
    equal(Math.max(...tint),1);
    ok(Math.min(...tint)>=0);
  }
  for(const index of [-1,5,Infinity,NaN])throws(()=>stellarColor(index),RangeError);
});

test('column-major frame follows apparent solar time, longitude and the celestial poles',()=>{
  for(const [latitude,longitude] of [[0,0],[90,180],[-90,-180],[49,2],[-34,-58]]){
    const basis=observerFrame(latitude,longitude);
    for(const [d,h] of [[0,12],[1,0],[79,24],[165,6],[350,18.75],[7200,10.5]]){
      const m=equatorialFrame(d,h,basis);
      const lambda=solarLongitude(d+h/24),s=Math.sin(lambda);
      const sun=[Math.cos(lambda),s*Math.cos(solarTilt),s*Math.sin(solarTilt)];
      close(distance(project(m,sun),projectSun(basis,solarAtTime(h,d))),0);
      close(distance(project(m,[0,0,1]),[0,Math.sin(latitude*rad),-Math.cos(latitude*rad)]),0);
      for(const star of stars.slice(0,5))close(Math.hypot(...project(m,star.direction)),1);
    }
  }
  // At equinox sunrise on the reference meridian, RA 0 h rises due east.
  close(distance(project(equatorialFrame(79.75,6),[1,0,0]),[1,0,0]),0);
  close(distance(project(equatorialFrame(79.75,6,observerFrame(0,90)),[1,0,0]),[0,1,0]),0);
  close(distance(project(equatorialFrame(79.75,6,undefined,[0,1,0]),[1,0,0]),[0,1,0]),0);
  const x=[1,0,0],atNoon=d=>project(equatorialFrame(d,12),x);
  close(angle(atNoon(79),atNoon(80)),.91,.02);
  close(distance(atNoon(79),atNoon(79+365)),0);
});

// JPL Horizons, Earth centre (500@399), observer quantities 1,9,10,20
// for targets 199, 299, 499, 599, 699, 799 and 899. Each row gives
// astrometric ICRF RA and Dec (°), V, illuminated % and distance (AU).
const epochs=[
  [2451545,[
    [272.08522,-24.42038,-0.734,97.48652,1.415469],
    [239.90118,-18.45185,-4.066,75.80544,1.137579],
    [330.52460,-13.18050,1.083,92.65057,1.849688],
    [23.86983,8.59590,-2.521,99.07602,4.621175],
    [38.76600,12.61628,0.104,99.78468,8.652797],
    [317.48381,-17.01884,5.942,99.98055,20.727171],
    [305.44265,-19.21243,7.853,99.99600,31.024498],
  ]],
  [2459205.25,[
    [271.06390,-25.01017,-1.268,99.88591,1.444413],
    [245.67899,-20.48069,-3.920,92.49273,1.521266],
    [20.95912,9.50419,-0.571,89.77907,0.807967],
    [302.49780,-20.57496,-1.977,99.76499,5.925849],
    [302.47626,-20.47520,0.682,99.93888,10.827033],
    [34.48999,13.30962,5.741,99.96016,19.171087],
    [349.41319,-5.73346,7.774,99.97419,30.116642],
  ]],
  [2460310.5,[
    [261.43838,-20.13226,0.508,26.98483,0.777545],
    [240.61023,-18.70317,-4.039,77.85869,1.181907],
    [266.69554,-23.95204,1.419,99.46008,2.423807],
    [33.36146,12.15114,-2.589,99.20193,4.481504],
    [335.46343,-11.95793,0.955,99.83633,10.294701],
    [46.68028,17.18580,5.691,99.96244,18.975415],
    [355.66652,-3.22401,7.775,99.97479,30.142563],
  ]],
];

test('the seven planetary tracks, phases, distances and magnitudes match sampled JPL epochs',()=>{
  for(const [jd,observations] of epochs){
    const bodies=planets(1+(jd-2451545)*365/365.25,12);
    deepEqual(bodies.map(b=>b.name),['Mercure','Vénus','Mars','Jupiter','Saturne','Uranus','Neptune']);
    for(const [i,p] of bodies.entries()){
      const [ra,dec,v,illuminated,au]=observations[i];
      close(Math.hypot(...p.direction),1);
      close(angle(p.direction,xyz(ra,dec)),0,[.005,.005,.01,.1,.16,.035,.02][i]);
      close(p.magnitude,v,.07);
      close(p.fraction,illuminated/100,.0001);
      close(p.distanceAU,au,i<3?.0002:.02);
      ok(p.radius>0&&p.radius<.001);
      equal(Math.max(...p.color),1);
      ok(Math.min(...p.color)>=0);
    }
    // Jupiter and Saturn on 21 December 2020, during the great conjunction.
    if(jd===2459205.25)close(angle(bodies[3].direction,bodies[4].direction),.102,.015);
  }
});

test('day zero, midnight, year crossings and old worlds keep continuous finite tracks',()=>{
  for(const f of [planets,equatorialFrame]){
    for(const d of [0,1,365,730,9999,18251])deepEqual(f(d,24),f(d+1,0));
    for(const [d,h] of [[-1,12],[0,11],[1,-1],[1,25],[NaN,0],[1,Infinity],[Number.MAX_VALUE,0]])
      throws(()=>f(d,h),RangeError);
  }
  for(const d of [0,1,365,9999,18251]){
    const now=planets(d,23.99999),next=planets(d+1,0);
    for(const [i,p] of now.entries())ok(angle(p.direction,next[i].direction)<.00001);
  }
  for(const p of planets(Number.MAX_SAFE_INTEGER,23)){
    close(Math.hypot(...p.direction),1);
    ok(Number.isFinite(p.magnitude)&&p.fraction>=0&&p.fraction<=1&&p.distanceAU>0);
  }
  for(const basis of [[],[1,0,0,1,0,0,0,0,1],Array(9).fill(NaN)])
    throws(()=>equatorialFrame(1,12,basis),RangeError);
  for(const solar of [[],[NaN,0,0],[0,0,0],[2,0,0]])
    throws(()=>equatorialFrame(1,12,undefined,solar),RangeError);
});
