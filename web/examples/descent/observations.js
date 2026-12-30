import {stars} from '../../src/celestial.js';
import {nightFrame} from '../../src/stellar-atlas.js';

export const seaChoices={auto:'auto',calme:'calm',houle:'swell',tempete:'storm'};
export const seaKey=state=>Object.keys(seaChoices).find(k=>seaChoices[k]===state)??'auto';

const guides=stars.filter(star=>star.name&&(star.magnitude<1.6||star.name==='Polaris'));
const key=name=>name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

// Include bright naked-eye landmarks. All the fainter stars still render.
export function observingList(day,hour,basis,solar){
  const {frame:f,bodies}=nightFrame(day,hour,basis,solar);
  const local=guides.map(({name,magnitude,direction:[x,y,z]})=>({
    name,magnitude,direction:[0,1,2].map(i=>x*f[i]+y*f[i+3]+z*f[i+6]),
  }));
  return [...bodies,...local].map(body=>({...body,id:key(body.name)}));
}

export function sightline(id,day,hour,basis,sky,solar){
  if(!id)return null;
  if(id==='lune')return sky.moon;
  return observingList(day,hour,basis,solar).find(body=>body.id===key(id))?.direction??null;
}
