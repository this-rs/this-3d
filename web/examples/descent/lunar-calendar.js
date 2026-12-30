// The URL stores an instant at the reference meridian. The observer
// edits local solar minutes. Crossing midnight also changes the date.
import {lunarSky} from '../../src/lunar-sky.js';

const minutes=1440;
export const lastDay=10000;
function split(total){
  const days=Math.floor(total/minutes);
  return {day:1+days,minute:total-days*minutes};
}
export function localTime(day,hour,longitude){
  return split(Math.round((day-1)*minutes+hour*60+4*longitude));
}
export function referenceTime(day,minute,longitude){
  const time=split((day-1)*minutes+minute-4*longitude);
  if(!Number.isFinite(time.day)||time.day<1||time.day>lastDay)return null;
  return {day:time.day,hour:time.minute/60};
}
export function localSky(day,minute,site){
  const time=referenceTime(day,minute,site.lon);
  return time&&lunarSky(time.day,time.hour,site.basis);
}

// One set of samples serves all positions of the time slider. The
// horizon is geometric. Refine the crossings before rounding to minutes.
export function dailyCurve(day,site){
  const points=[],events=[];
  let previous;
  for(let m=0;m<=minutes;m+=15){
    const sky=localSky(day,m,site);
    if(!sky){previous=null;continue;}
    const above=sky.moon[1]>=0;
    points.push({minute:m,altitude:Math.asin(sky.moon[1])*180/Math.PI,height:sky.tide.height});
    if(previous&&above!==(previous.moon[1]>=0)){
      let lo=m-15,hi=m;
      for(let j=0;j<10;j++){
        const mid=(lo+hi)/2;
        if((localSky(day,mid,site).moon[1]>=0)===above)hi=mid;
        else lo=mid;
      }
      events.push({rise:above,minute:Math.round((lo+hi)/2)});
    }
    previous=sky;
  }
  return {points,events};
}

// Search alignments in six-hour windows and refine only those close
// enough to include a visible eclipse. At most 3 h to the midpoint
// (~2° of elongation), plus ~1° of parallax and the disc radii.
export function nextEclipse(day,minute,site){
  const from=(day-1)*minutes+minute;
  const sample=t=>localSky(day,t-from+minute,site);
  const magnitude=sky=>!sky||sky.moon[1]<=0?0:sky.sun[1]>0?sky.solarEclipse:sky.lunarEclipse;
  let skip=magnitude(sample(from))>0;
  let best=0,first,last;
  search:for(let start=from;start<from+365*minutes;start+=360){
    const middle=sample(start+180);
    if(!middle)break;
    const {sun,positionKm:p,distanceKm}=middle;
    const alignment=Math.abs(sun[0]*p[0]+sun[1]*p[1]+sun[2]*p[2])/distanceKm;
    if(alignment<Math.cos(4*Math.PI/180)){
      if(best)break;
      skip=false;
      continue;
    }
    // Sample every selectable minute, including grazing events near the horizon.
    for(let i=1;i<=360;i++){
      const t=start+i;
      const cover=magnitude(sample(t));
      if(!cover){
        if(best)break search;
        skip=false;
      }else if(!skip&&cover>=best){
        if(cover>best)first=t;
        last=t;
        best=cover;
      }
    }
  }
  if(!best)return null;
  // Totality can span several samples. Aim at its middle, not a contact.
  return split(Math.round((first+last)/2));
}

// Look for a bright night around the next opposition. In the polar
// day there may be no usable night this lunation.
export function nextFullMoon(day,minute,site){
  const start=(day-1)*minutes+minute;
  const sky=localSky(day,minute,site);
  if(!sky)return null;
  let cycles=(1.5-sky.phase)%1;
  if(cycles<.04)cycles++;
  const centre=Math.round(cycles*29.53059*minutes);
  let best=0,when;
  for(let advance=Math.max(1,centre-3*minutes);advance<=centre+3*minutes;advance+=10){
    const a=localSky(day,minute+advance,site);
    if(!a||a.sun[1]>-.08||a.moon[1]<=0||a.fraction<.99)continue;
    const score=a.fraction+.01*a.moonlight;
    if(score>best){best=score;when=start+advance;}
  }
  return best?split(when):null;
}
