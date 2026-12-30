import {lunarSky} from '../../src/lunar-sky.js';
import {observingList} from './observations.js';
import {openOcean} from '../../src/ocean.js';
import {dailyCurve,lastDay,localSky,localTime,nextEclipse,nextFullMoon,referenceTime} from './lunar-calendar.js';

const degrees=180/Math.PI;
const two=v=>String(v).padStart(2,'0');
const clock=m=>two(Math.floor(m/60))+':'+two(m%60);
const altitude=moon=>degrees*Math.asin(Math.max(-1,Math.min(1,moon[1])));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

// Keep shared links in step with the telescope in both renderers.
export function updateMoonLink(active,target='lune'){
  const url=new URL(location.href);
  if(active)url.searchParams.set('viser',target);
  else url.searchParams.delete('viser');
  if(url.href!==location.href)history.replaceState(history.state,'',url);
}

// Project onto the observer's image plane. The bright limb faces the
// Sun, including in the southern hemisphere and in a tilted crescent.
function icon($,a){
  const {sun,moon,fraction,solarEclipse,lunarEclipse,positionKm,distanceKm}=a;
  const target=solarEclipse?sun:moon;
  const [x,y,z]=target,h=Math.hypot(x,z);
  const right=h>1e-10?[-z/h,0,x/h]:[1,0,0];
  const down=h>1e-10?[x*y/h,-h,z*y/h]:[0,0,1];
  const angle=degrees*Math.atan2(dot(sun,down),dot(sun,right));
  const disc=$('#lunar-disc'),arc=solarEclipse?20:20*(2*fraction-1);
  $('#lunar-rim').setAttribute('stroke',solarEclipse>.97?'#fff5cf':'#7996ae');
  $('#lunar-rim').setAttribute('stroke-width',solarEclipse>.97?2:.6);
  disc.setAttribute('d','M0 -20 A20 20 0 0 1 0 20 A'+Math.abs(arc)+' 20 0 0 '+Number(arc>0)+' 0 -20Z');
  disc.setAttribute('transform','rotate('+angle+')');
  disc.setAttribute('fill',solarEclipse?'#ffcd72':'url(#moon-stone)');
  disc.setAttribute('opacity',solarEclipse?1:.6+.4*a.lunarTransmission);
  function shadow(id,v,scale,radius){
    const mask=$(id);
    mask.setAttribute('cx',dot(v,right)*scale);
    mask.setAttribute('cy',dot(v,down)*scale);
    mask.setAttribute('r',radius*scale);
  }
  shadow('#solar-mask',moon,solarEclipse?20/a.sunRadius:0,a.moonRadius);
  const umbra=6371-distanceKm*Math.sin(a.sunRadius)*(1-6371/695700);
  shadow('#earth-shadow',sun.map((v,i)=>-v*distanceKm-positionKm[i]),lunarEclipse?20/1737.4:0,umbra);
}

function phaseName({fraction,waxing,moon,solarEclipse,lunarEclipse,lunarTransmission}){
  const event=solarEclipse?'Éclipse solaire':lunarEclipse&&moon[1]>0?'Éclipse lunaire':'';
  if(!event&&moon[1]>0&&lunarTransmission<.995)
    return 'Pénombre · −'+Math.round(100*(1-lunarTransmission))+' % de lumière';
  const name=fraction<.01?'Nouvelle lune':fraction>.99?'Pleine lune':
    Math.abs(fraction-.5)<.035?(waxing?'Premier quartier':'Dernier quartier'):
    (fraction>.5?'Gibbeuse ':'Lune ')+(waxing?'croissante':'décroissante');
  const cover=solarEclipse||lunarEclipse;
  // A thin crescent of sunlight still means partial, even at 99.9%.
  const rate=event&&cover<1?Math.max(1,Math.min(99,Math.round(100*cover))):Math.round(100*(event?cover:fraction));
  return (event||name)+' · '+rate+' %';
}

const heightY=alt=>40-.4*alt;
const tideY=height=>40-45*height;
function plot($,day,site){
  const {points,events}=dailyCurve(day,site);
  function path(selector,y){
    $(selector).setAttribute('d',points.map((p,i)=>(i?'L':'M')+(p.minute/4)+' '+y(p).toFixed(2)).join(' '));
  }
  path('#height-curve',p=>heightY(p.altitude));
  path('#tide-curve',p=>tideY(p.height));
  const times=events.map(e=>(e.rise?'Lever ':'Coucher ')+clock(e.minute));
  $('#lunar-events').textContent='Lune · '+(times.join(' · ')||
    (points[0]?.altitude>=0?'Toujours levée':'Sous l’horizon toute la journée'));
}

export function lunarPanel(dialog){
  const $=selector=>dialog.querySelector(selector);
  const number=$('#solar-number'),season=$('#solar-day'),time=$('#solar-hour');
  const aim=$('#moon-aim'),slider=$('#lunar-minute'),notice=$('#solar-state');
  const target=$('#sky-target'),sea=$('#ocean-state');
  const groups=target.querySelectorAll('optgroup');
  const entries=new Map();
  const date=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'long',timeZone:'UTC'});
  const dates=Array.from(season.options);
  let site,initial,local,landed,plotted;
  const minute=()=>time.valueAsNumber/60000;
  function showTargets(t,sky){
    const bodies=observingList(t.day,t.hour,site.basis);
    for(const body of bodies){
      let option=entries.get(body.id);
      if(!option){
        option=new Option(body.name,body.id);
        groups[body.radius?0:1].append(option);
        entries.set(body.id,option);
      }
      const degrees=Math.round(altitude(body.direction));
      const text=body.name+' · '+degrees+'°';
      if(option.text!==text)option.text=text;
    }
    const selected=bodies.find(body=>body.id===target.value);
    const [x,y,z]=selected?.direction??sky.moon;
    aim.parentElement.hidden=!landed||y<0;
    const azimuth=(Math.round(Math.atan2(x,-z)*degrees)+360)%360;
    const label=$('#object-position');
    const day=sky.sun[1]>-.10&&sky.solarEclipse<.98;
    label.textContent=selected?(y<0?'Sous l’horizon':day?'Ciel trop clair':'Azimut '+azimuth+'°')+
      ' · Magnitude '+selected.magnitude.toFixed(1).replace('.',','):'';
  }
  function showDay(day){
    if(season.options.length>dates.length)season.remove(dates.length);
    const ordinal=((day-1)%365+365)%365+1;
    if(!dates.some(o=>+o.value===ordinal))
      season.add(new Option(date.format(Date.UTC(2025,0,ordinal)),ordinal));
    season.value=String(ordinal);
  }
  function selected(){
    if(!number.validity.valid||!time.validity.valid)return null;
    const day=number.valueAsNumber,m=minute();
    // Opening and applying without edits preserves sub-minute solar time.
    if(day===local.day&&m===local.minute)return initial;
    return referenceTime(day,m,site.lon);
  }
  function preview(){
    const t=selected();
    $('#solar-apply').disabled=!t;
    $('#next-full').disabled=$('#next-eclipse').disabled=!t;
    $('#lunar-readout').setAttribute('aria-hidden',String(!t));
    $('#lunar-forecast').setAttribute('aria-hidden',String(!t));
    slider.disabled=!t;
    notice.textContent=t?'':'Choisis un instant entre les jours 1 et '+lastDay+' au méridien de référence.';
    if(!t)return;
    const day=number.valueAsNumber,m=minute();
    if(plotted!==day){showDay(day);plot($,day,site);plotted=day;}
    const a=lunarSky(t.day,t.hour,site.basis);
    const {moon,tide}=a,angle=altitude(moon);
    const azimuth=(Math.round(Math.atan2(moon[0],-moon[2])*degrees)+360)%360;
    $('#lunar-phase').textContent=phaseName(a);
    $('#lunar-position').textContent=(angle<0?'Sous l’horizon ':'Hauteur ')+Math.round(angle)+'° · Azimut '+azimuth+'°';
    $('#lunar-distance').textContent='Terre–Lune · '+Math.round(a.distanceKm).toLocaleString('fr-FR')+' km';
    const cm=Math.round(100*tide.height);
    const trend=(localSky(day,m+3,site)?.tide.height??tide.height)-(localSky(day,m-3,site)?.tide.height??tide.height);
    const direction=Math.abs(trend)<.0002?'étale':trend>0?'montante':'descendante';
    $('#lunar-tide').textContent='Marée d’équilibre '+(cm>0?'+':'')+cm+' cm · '+direction;
    icon($,a);
    slider.value=String(m);
    slider.setAttribute('aria-valuetext',clock(m));
    $('#lunar-marker').setAttribute('transform','translate('+m/4+' 0)');
    for(const [id,y] of [['#moon-point',heightY(angle)],['#tide-point',tideY(tide.height)]]){
      $(id).setAttribute('cx',m/4);
      $(id).setAttribute('cy',y);
    }
    showTargets(t,a);
  }
  function choose({day,minute}){
    number.value=String(day);
    time.value=clock(minute);
    preview();
  }
  season.onchange=()=>{
    const day=number.validity.valid?number.valueAsNumber:local.day;
    number.value=String(365*Math.floor((day-1)/365)+Number(season.value));
    preview();
  };
  number.oninput=time.oninput=preview;
  target.onchange=()=>{preview();aim.checked=landed&&!aim.parentElement.hidden;};
  slider.oninput=()=>{time.value=clock(slider.valueAsNumber);preview();};
  function jump(search,message){
    if(!selected())return;
    const result=search(number.valueAsNumber,minute(),site);
    if(!result){notice.textContent=message;return;}
    target.value='lune';
    choose(result);
    aim.checked=landed;
  }
  $('#next-eclipse').onclick=()=>jump(nextEclipse,'Aucune éclipse au-dessus de l’horizon ici dans les 365 prochains jours.');
  $('#next-full').onclick=()=>jump(nextFullMoon,'La prochaine pleine lune ne sera pas visible de nuit ici.');
  return {
    show(frame,day,hour,ground,zoomed,body='lune',seaState='auto'){
      site=frame;
      initial={day,hour};
      local=localTime(day,hour,frame.lon);
      number.min=String(localTime(1,0,site.lon).day);
      number.max=String(localTime(lastDay,24,site.lon).day);
      landed=ground;
      plotted=undefined;
      aim.checked=!!zoomed;
      sea.value=seaState;
      sea.parentElement.hidden=!openOcean(site);
      choose(local);
      target.value=entries.has(body)?body:'lune';
      preview();
      dialog.showModal();
    },
    selected,
    get aiming(){return !aim.parentElement.hidden&&aim.checked;},
    get target(){return target.value;},
    get seaState(){return sea.value;},
    busy(value){
      $('#solar-fields').disabled=time.disabled=value;
      $('#solar-apply').disabled=value||!selected();
    },
  };
}
