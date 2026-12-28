import {hailJourney} from '../../src/hail.js';

// Ice and air only. The liquid contributes to the visible diameter
// but never to the pore volume of a freshly frozen layer.
const solidVolume=s=>Math.max(0,Math.PI/6*s.diameter**3-s.water/1000);
const clamp=x=>Math.max(0,Math.min(1,x));

export function bulkAir(body){
  return body.ice>0?clamp(1-body.ice/(917*Math.max(1e-16,solidVolume(body)))):0;
}

// Reduced scattering per unit void fraction in m^-1. Approximate
// transport efficiency 0.12 and effective bubble radius 65 microns.
export const airScattering=.75*.12/.000065;

// Volume fractions of trapped air in twelve equal radial intervals.
// Overlap the actual frozen-volume increments with each interval.
// The melt model removes volume and ice mass proportionally, so the
// normalised profile survives shrinkage until no ice remains.
export function hailPorosity(history,body){
  const profile=new Float32Array(12);
  if(!(body.ice>0))return profile;
  const volume=solidVolume(body)*(1+(body.melted??0)/body.ice);
  if(!(volume>0))return profile;
  let previous=0,mass=0,bin=0;
  for(const sample of history){
    const current=sample.time>=body.time?body:sample;
    const ice=current.ice+(current.melted??0);
    const end=Math.min(volume,solidVolume(current)*(ice/current.ice));
    if(end>previous){
      const air=clamp(1-(ice-mass)/(917*(end-previous)));
      while(bin<profile.length){
        const lo=volume*(bin/profile.length)**3;
        const hi=volume*((bin+1)/profile.length)**3;
        profile[bin]+=air*(Math.min(hi,end)-Math.max(lo,previous))/(hi-lo);
        if(hi>end)break;
        bin++;
      }
      previous=end;
      mass=ice;
    }
    if(current===body||bin===profile.length)break;
  }
  return profile;
}

// Record only the selected source. Following the live weather at each
// frame would silently exchange the embryo during playback.
export function followHail(column){
  const {formed,ground,release,history}=hailJourney(column,true);
  if(!formed||!ground)return;
  const scale=Math.max(...history.map(s=>s.diameter));
  const apex=history.reduce((a,b)=>a.altitude>b.altitude?a:b);
  for(const sample of [history[0],release,ground])sample.porosity=hailPorosity(history,sample);
  return {scale,apex,release,ground,history};
}

export function sampleHail(track,progress){
  const {ground,history}=track;
  if(progress<=0)return history[0];
  if(progress>=1)return ground;
  // Steps shorten at cloud base and ground. Seek by physical time.
  const time=ground.time*progress;
  let i=0,j=history.length-1;
  while(j>i+1){
    const mid=(i+j)>>1;
    if(history[mid].time<time)i=mid;
    else j=mid;
  }
  const a=history[i],b=history[j],t=(time-a.time)/(b.time-a.time);
  const state={phase:b.phase};
  for(const key in a)if(typeof a[key]==='number')state[key]=a[key]+t*(b[key]-a[key]);
  // Interpolate volume alongside mass. Linear interpolation of a
  // diameter would make fully dense wet ice exceed 917 kg/m³.
  const cubed=a.diameter**3+t*(b.diameter**3-a.diameter**3);
  state.diameter=Math.min(Math.max(a.diameter,b.diameter),Math.cbrt(cubed));
  state.density=(state.ice+state.water)*6/(Math.PI*cubed);
  state.porosity=hailPorosity(history,state);
  return state;
}

export function hailStage(body){
  if(body.ice<=0)return 'Goutte';
  if(body.melted>0)return 'Fonte partielle';
  if(body.phase==='fall')return 'Sous le nuage';
  const rising=body.updraft>body.speed;
  if(body.diameter<.005)return rising?'Neige roulée ↑':'Neige roulée ↓';
  if(body.phase==='wet')return rising?'Croissance humide ↑':'Croissance humide ↓';
  return rising?'Croissance sèche ↑':'Croissance sèche ↓';
}
