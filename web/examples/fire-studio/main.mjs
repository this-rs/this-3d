import {FUELS,combustion,createFire,fuelProperties} from '../../presentation/combustion.js';
import {makeScene} from './scene.mjs';

const presets={
  wood:['Bois','(C₆H₁₀O₅)ₙ',20,'M6 17 20 9M6 11l10-6 4 2v3L9 18M9 10 5 8 2 10v6l4 2 3-2zM2 10l4 2 3-2M6 12v5M10 19l9-5 3 2-9 5z'],
  charcoal:['Charbon','C',0,'M3 14 8 6l6-2 6 5 2 7-5 4-10-1zM8 6l4 5 8-2M12 11 7 19M12 11l5 9'],
  ethanol:['Éthanol','C₂H₆O',0,'M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12zM9 14q0 3 3 3'],
  methane:['Méthane','CH₄',0,'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M9 9 6 6M15 15l3 3m-9-3-3 3m9-9 3-3M2 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0m16 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M2 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0m16 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
  propane:['Propane','C₃H₈',0,'M9 6V3h6v3m-3 0c-5 0-6 3-6 5v9h12v-9c0-2-1-5-6-5M8 20v2m8-2v2M6 11h12M6 17h12'],
  wax:['Paraffine','C₂₅H₅₂',0,'M7 11h10v10H7zM12 11V8m0-6Q7 8 12 8q5 0 0-6M7 14q1.5-2 3 0t3 0 4 0'],
};
// Illustrative appliance settings, not intrinsic burn rates. Each row gives
// wet kg, dry g/s and available g/s of dry air.
const loads={wood:[1,1,16],charcoal:[.5,.30,8],ethanol:[.25,.1,2],methane:[.25,.06,2],
  propane:[.25,.1,3],wax:[.1,.0014,.04]};
const $=s=>document.querySelector(s), id=name=>$('#'+name);
const number=(n,precision=2)=>n.toFixed(precision).replace('.',',');
const flow=n=>n<.01?number(n*1000,1)+' mg/s':number(n,n<.1?3:2)+' g/s';
const labels={mass:n=>number(n)+' kg',feed:flow,air:flow,moisture:n=>n+' %'};
const value=name=>id(name).valueAsNumber;
const icon=path=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
const measure=(name,n,unit,precision)=>{id(name).innerHTML=number(n,precision)+' <span>'+unit+'</span>';};
const grams=(name,n)=>n>=1?measure(name,n,'kg',3):n>0&&n<.001?measure(name,n*1e6,'mg',1):measure(name,1000*n,'g',n>.1?1:2);
let fuel='wood',fire,initial,batch,paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
let elapsed=0,phase=0,scene,last=0,afterglow=0;
const canvas=$('canvas');
const gl=canvas.getContext('webgl2',{antialias:true});
if(gl)scene=makeScene(canvas,gl,draw);
else {id('fallback').hidden=false;id('camera').disabled=true;}

function rates(){return {feedKgS:value('feed')/1000,airKgS:value('air')/1000};}
function current(){
  const {feedKgS,airKgS}=rates();
  const actual=fire.lit?Math.min(feedKgS,airKgS/fuelProperties(fuel).airKgPerKg):0;
  const powerW=actual*batch.netJ/batch.burnedKg;
  return {powerW,limited:fire.lit&&actual<feedKgS};
}
function draw(){
  if(!fire)return;
  scene?.draw({fuel,time:phase,powerW:current().powerW,remaining:fire.remainingKg/initial.massKg,afterglow});
}
function stop(){
  if(fire.lit&&(fuel==='wood'||fuel==='charcoal'))afterglow=.68;
  fire.stop();
  last=0;
  scene?.quality(0);
}
function display(){
  const {powerW,limited}=current(), total=fire.totals();
  const state=!fire.remainingKg?'Charge épuisée':!fire.lit?'Éteint':paused?'En pause':limited?'Air limité':'En combustion';
  if(id('state').textContent!==state)id('state').textContent=state;
  id('state').style.color=fire.lit?'':'#bbc4cf';
  id('toggle').textContent=fire.lit?'Éteindre':'Allumer';
  id('toggle').disabled=!fire.remainingKg||!value('air');
  id('left').textContent=number(total.remainingKg*1000,1)+' g';
  const ticks=Math.floor(elapsed*10+1e-8), two=n=>String(n).padStart(2,'0');
  $('time').textContent=two(Math.floor(ticks/600))+':'+two(Math.floor(ticks/10)%60)+','+ticks%10;
  if(powerW<1000)measure('power',powerW,'W',1);
  else measure('power',powerW/1000,'kW',2);
  if(total.netJ<1000)measure('energy',total.netJ,'J',1);
  else if(total.netJ<1e6)measure('energy',total.netJ/1000,'kJ',1);
  else measure('energy',total.netJ/1e6,'MJ',3);
  grams('burned',total.burnedKg);grams('oxygen',total.oxygenKg);
  grams('co2',total.co2Kg);grams('water',total.waterKg);
}
function range(name){
  const el=id(name),val=value(name);
  el.style.setProperty('--pos',(val-el.min)/(el.max-el.min)*100+'%');
  $('output[for="'+name+'"]').textContent=el.disabled?'—':labels[name](val);
}
function pause(p){
  paused=p;last=0;
  if(paused){scene?.quality(0);draw();}
  id('pause').innerHTML=icon(p?'M6 3l15 9-15 9z':'M5 3h5v18H5zm9 0h5v18h-5z');
  id('pause').setAttribute('aria-label',p?'Reprendre':'Pause');
  display();
}
function reset(){
  initial={fuel,massKg:value('mass'),moisture:value('moisture')/100};
  batch=combustion(initial);
  fire=createFire(initial);
  if(value('air'))fire.ignite();
  elapsed=0;phase=1.75;last=0;afterglow=0;
  id('available').textContent=number(batch.netJ/1e6)+' MJ';
  id('needed').textContent=number(batch.airKg)+' kg';
  display();draw();
}
function select(name){
  fuel=name;
  document.documentElement.style.setProperty('--accent',['methane','propane','ethanol'].includes(name)?'#79ccff':'#ff9c52');
  for(const button of id('fuels').children)button.setAttribute('aria-pressed',String(button.dataset.fuel===fuel));
  const [title,formula,moisture]=presets[name];
  const [mass,feed,air]=loads[name];
  id('mass').value=mass;
  for(const [key,base,parts] of [['feed',feed,20],['air',air,40]]){
    const el=id(key);
    el.step=Number((base/parts).toPrecision(8));
    el.max=Number((base*3).toPrecision(8));
    el.min=key==='feed'?el.step:0;
    el.value=base;
    range(key);
  }
  range('mass');
  id('heading').textContent=title;
  id('chem').textContent=formula;
  id('pci').textContent='PCI '+number(fuelProperties(fuel).lhvMJkg).replace(/,00$/,'')+' MJ/kg';
  id('moisture').disabled=!['wood','charcoal'].includes(fuel);
  id('moisture').value=moisture;
  range('moisture');reset();
}
for(const key of FUELS){
  const button=document.createElement('button');
  button.innerHTML=icon(presets[key][3])+presets[key][0];
  button.dataset.fuel=key;
  button.onclick=()=>{if(key!==fuel)select(key);};
  id('fuels').append(button);
  const kg=combustion({fuel:key,massKg:1});
  const columns=[fuelProperties(key).lhvMJkg,kg.airKg,kg.co2Kg,kg.waterKg];
  $('tbody').insertAdjacentHTML('beforeend','<tr><td>'+presets[key][0]+'</td>'+columns.map(n=>'<td>'+number(n)+'</td>').join('')+'</tr>');
}
for(const name of Object.keys(labels)){
  range(name);
  id(name).oninput=()=>{
    range(name);
    if(name==='mass'||name==='moisture')reset();
    else {
      if(!value('air'))stop();
      display();draw();
    }
  };
}
id('camera').onclick=()=>scene?.reset();
id('reset').onclick=reset;
id('toggle').onclick=()=>{
  if(fire.lit)stop();
  else {afterglow=0;fire.ignite();last=0;}
  display();draw();
};
id('pause').onclick=()=>pause(!paused);
id('info').onclick=()=>id('compare').showModal();
id('export').onclick=()=>{
  const data={...initial,elapsedS:elapsed,...rates(),powerW:current().powerW,lit:fire.lit,...fire.totals()};
  const csv=[Object.keys(data),Object.values(data)].map(row=>row.map(x=>String(x).replace('.',',')).join(';')).join('\r\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff'+csv+'\r\n'],{type:'text/csv;charset=utf-8'}));
  link.download='this-3d-'+fuel+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
select('wood');
pause(paused);
let lastRead=0;
function frame(now){
  if(!paused&&!document.hidden&&!id('compare').open&&(fire.lit||afterglow)){
    const dt=last?Math.min(.25,(now-last)/1000):0;
    last=now;
    if(dt>0){
      if(fire.lit){
        const seconds=dt*Number(id('speed').value);
        fire.step({dt:seconds,...rates()});
        elapsed+=seconds;
        if(!fire.lit&&(fuel==='wood'||fuel==='charcoal'))afterglow=.68;
      }else{
        // The cooling ember glow is purely visual. It consumes no additional
        // fuel and adds nothing to the heat or gas measurements.
        afterglow*=Math.exp(-dt/1.65);
        if(afterglow<.01)afterglow=0;
      }
      scene?.quality(fire.lit||afterglow?dt:0);
      // Faster experiments still show the flame at a readable speed.
      phase+=Math.min(.075,dt);
      if(now-lastRead>=90||!fire.lit){display();lastRead=now;}
      draw();
    }
  }else last=0;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.addEventListener('pagehide',event=>{if(!event.persisted)scene?.dispose();});
