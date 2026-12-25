import {createStudio,sequence} from './studio.js';
import {adapter} from './adapter.js';

const $=selector=>document.querySelector(selector);
const canvas=$('canvas'), play=$('#play'), seek=$('#seek'), busy=$('#busy');
const cuts=document.querySelectorAll('nav button');
const meter=$('#meter'),fps=$('#fps');
const clock=tick=>'00:'+String(Math.floor(tick/60)).padStart(2,'0');
const clamp=(value,limit)=>Math.max(-limit,Math.min(limit,value));
let view,observer,request,start,drag,previous;
let tick=0,yaw=0,pitch=0,running=false,exposing=false,closed=false;

// Count frames submitted during playback, never timeline ticks or photo samples.
// Keep a second of RAF timestamps, or one complete interval at very low rates.
const timestamps=[];
let lastReport;
function resetRate(){
  timestamps.length=0;
  lastReport=undefined;
  fps.textContent=running?'… i/s':'Pause';
}
function recordFrame(now){
  timestamps.push(now);
  while(timestamps.length>2 && timestamps[1]<=now-1000)timestamps.shift();
  const elapsed=now-timestamps[0];
  if(elapsed<300 || now-(lastReport??0)<300)return;
  lastReport=now;
  const rate=1000*(timestamps.length-1)/elapsed;
  fps.textContent=rate.toFixed(1).replace('.',',')+' i/s';
}

function pause(){
  running=false;
  meter.classList.remove('active');
  if(lastReport===undefined)fps.textContent='Pause';
  play.textContent=tick===sequence.duration?'Rejouer':'Lecture';
  play.classList.remove('playing');
}
function close(message){
  if(closed)return;
  closed=true;
  pause();
  cancelAnimationFrame(request);
  observer?.disconnect();
  $('main').classList.remove('live');
  $('#status').textContent=message;
  if(!exposing)view?.dispose();
}

function render(force=false){
  const width=Math.min(1920,Math.max(1,Math.round(canvas.clientWidth*devicePixelRatio)));
  const height=Math.round(width*9/16);
  const resized=canvas.width!==width || canvas.height!==height;
  if(resized || !previous){
    if(resized)view.resize(width,height);
    const gl=canvas.getContext('webgl2');
    $('#resolution').textContent=gl.drawingBufferWidth+'×'+gl.drawingBufferHeight;
    resetRate();
  }
  if(!resized && !force && previous?.tick===tick && previous.yaw===yaw && previous.pitch===pitch)return;
  const shot=view.draw(tick,yaw,pitch);
  if(shot!==previous?.shot){
    for(const button of cuts)button.setAttribute('aria-pressed',String(button.dataset.shot===shot));
  }
  seek.valueAsNumber=Math.round(tick);
  if(Math.floor(previous?.tick/60)!==Math.floor(tick/60)){
    $('#time').value=clock(tick)+' / '+clock(sequence.duration);
  }
  previous={tick,yaw,pitch,shot};
  return true;
}

// Coalesce scrubbing, orbit input and resizes, including when paused.
function schedule(){
  if(!closed && !exposing)request??=requestAnimationFrame(update);
}
function update(now){
  request=undefined;
  if(running){
    start??=now-tick*1000/60;
    tick=Math.min(sequence.duration,(now-start)*.06);
    if(tick===sequence.duration)pause();
    else schedule();
  }
  if(render() && running)recordFrame(now);
}
play.onclick=()=>{
  if(running)return pause();
  if(tick===sequence.duration)tick=0;
  running=true;
  meter.classList.add('active');
  resetRate();
  start=undefined;
  play.textContent='Pause';
  play.classList.add('playing');
  schedule();
};
seek.oninput=()=>{tick=seek.valueAsNumber;pause();schedule();};
function reset(){
  pause();
  yaw=pitch=0;
  render();
}
$('#home').onclick=reset;
for(const button of cuts)button.onclick=()=>{tick=Number(button.dataset.tick);reset();};

function turn(dx,dy){
  pause();
  yaw=clamp(yaw+dx,.55);
  pitch=clamp(pitch+dy,.4);
  schedule();
}
canvas.onpointerdown=e=>{
  if(exposing || !e.isPrimary || e.button!==0)return;
  pause();
  canvas.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,x:e.clientX,y:e.clientY};
};
canvas.onpointermove=e=>{
  if(e.pointerId!==drag?.id)return;
  turn((drag.x-e.clientX)/canvas.clientWidth,(drag.y-e.clientY)/canvas.clientHeight);
  drag.x=e.clientX;
  drag.y=e.clientY;
};
canvas.onlostpointercapture=()=>{drag=undefined;};
canvas.onkeydown=e=>{
  if(exposing)return;
  switch(e.key){
    case ' ':play.click();break;
    case 'Home':reset();break;
    case 'ArrowLeft':turn(-.045,0);break;
    case 'ArrowRight':turn(.045,0);break;
    case 'ArrowUp':turn(0,-.045);break;
    case 'ArrowDown':turn(0,.045);break;
    default:return;
  }
  e.preventDefault();
};

function save(src,kind){
  const link=document.createElement('a');
  link.href=src;
  link.download='meridien-'+kind+'-'+Math.round(tick)+'.png';
  link.click();
}
$('#save').onclick=()=>{
  pause();
  render(true); // The browser may have discarded the last drawing buffer.
  save(canvas.toDataURL('image/png'),'vue');
};
$('#photo').onclick=async()=>{
  pause();
  drag=undefined;
  exposing=true;
  cancelAnimationFrame(request);
  request=undefined;
  const controls=document.querySelectorAll('button,input');
  for(const control of controls)control.disabled=true;
  busy.textContent='Calcul de la photo…';
  try{
    const png=await view.photo(tick,yaw,pitch);
    if(!closed)save(png,'photo');
    busy.textContent='';
  }catch(error){
    busy.textContent='Photo indisponible. Le bouton PNG enregistre la vue actuelle.';
    console.error(error);
  }finally{
    exposing=false;
    for(const control of controls)control.disabled=false;
    if(closed)view.dispose();
    else {previous=undefined;schedule();}
  }
};

try{
  view=createStudio(canvas);
  const {kind,renderer}=adapter(canvas.getContext('webgl2'));
  $('#adapter').textContent={software:'Logiciel',gpu:'GPU',unknown:'WebGL 2'}[kind];
  if(renderer)meter.title=renderer;
  seek.max=sequence.duration;
  render();
  $('main').classList.add('live');
  observer=new ResizeObserver(schedule);
  observer.observe(canvas);
  canvas.addEventListener('webglcontextlost',()=>close('Rendu interrompu. Recharge la page pour relancer la scène.'));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
  addEventListener('pagehide',e=>{
    if(e.persisted)pause();
    else close('');
  });
}catch(error){
  close('Trois captures du moteur. La vue interactive n’a pas pu démarrer.');
  console.error(error);
}
