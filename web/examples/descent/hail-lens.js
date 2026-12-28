import {hailJourney} from '../../src/hail.js';

// Record only the selected source. Following the live weather at each
// frame would silently exchange the embryo during playback.
export function followHail(column){
  const {formed,ground,release,history}=hailJourney(column,true);
  if(!formed||!ground)return;
  const scale=Math.max(...history.map(s=>s.diameter));
  const apex=history.reduce((a,b)=>a.altitude>b.altitude?a:b);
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
  if(t===1)return b;
  const state={phase:b.phase};
  for(const key in a)if(key!=='phase')state[key]=a[key]+t*(b[key]-a[key]);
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
