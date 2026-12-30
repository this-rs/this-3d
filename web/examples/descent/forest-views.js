import {atlasRoute,reliefViews,valleyViews} from './scene-start.js';
import {radius} from './planet-cell.js';

// The lake cameras were composed in the original summer light. Elsewhere
// a morning at the equinox keeps both hemispheres lit in the same visit.
const lake={lat:0,lon:0,hour:7.6,day:172};
const degrees=180/(radius*Math.PI);
const waterfront={lat:-355*degrees,lon:-555*degrees,hour:8.2,day:80};
export const forestViews=new Map([
  ...valleyViews,
  ['#bourg',waterfront],['#pont',waterfront],['#arcades',waterfront],['#visage',waterfront],
  ['#jogging',lake],['#feuilles',lake],['#nervures',lake],['#cimes',lake],['#lisiere',lake],['#foret',lake],
  ['#aiguilles',{lat:-63,lon:-174}],['#epicea',{lat:-48,lon:-140}],
  ['#ramure',{lat:-48,lon:-140}],['#racines',{lat:4,lon:122}],
]);
const regions=new Set(['4,122','39,-84','-63,-174','-48,-140']);

export function forestSun(hash,params){
  let preset=forestViews.get(hash)??reliefViews.get(hash);
  if(!preset){
    const route=atlasRoute.exec(hash);
    if(!route||!['vol','sol'].includes(route[1]))return;
    const lat=Number(route[2]),lon=Number(route[3]);
    if(!regions.has(lat+','+lon))return;
    preset={lon};
  }
  function setting(key,min,max,fallback){
    const value=params.get(key);
    return value?.trim()&&+value>=min&&+value<=max?+value:fallback;
  }
  return {
    solarHour:setting('heure',0,24,preset.hour??((9.5-preset.lon/15+24)%24)),
    solarDay:setting('jour',1,10000,preset.day??80),
  };
}
