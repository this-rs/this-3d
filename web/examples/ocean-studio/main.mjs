import * as THREE from 'three';
import {createOceanView} from '../../presentation/ocean.js';
import {createSwell} from '../../presentation/swell.js';

const byId=id=>document.getElementById(id);
const canvas=document.querySelector('canvas'), gl=canvas.getContext('webgl2',{antialias:true});
if(!gl){
  byId('warning').hidden=false;
  for(const control of document.querySelectorAll('button,input'))control.disabled=true;
}else start();

function start(){
  const renderer=new THREE.WebGLRenderer({canvas,context:gl,antialias:true});
  const ocean=createOceanView({renderer,quality:canvas.clientWidth<600?'low':'high'});
  const wind=byId('wind'),frame=byId('frame'),play=byId('play');
  const defaults={weather:'sunset',mode:'beauty',wind:10,time:2,yaw:0,pitch:-.06};
  const state={...defaults};
  let playing=!matchMedia('(prefers-reduced-motion: reduce)').matches;
  let previous,request,scale=1,slow=0,fast=0;
  const format=(n,d=2)=>n.toFixed(d).replace('.',',');
  const limit=(v,min,max)=>Math.max(min,Math.min(v,max));
  function progress(input){
    input.style.setProperty('--progress',100*input.value/input.max+'%');
  }
  function metrics(){
    const {waves}=createSwell({wind:state.wind});
    const variance=waves.reduce((sum,w)=>sum+.5*w.amplitude*w.amplitude,0);
    const peak=waves.reduce((a,b)=>a.amplitude>b.amplitude?a:b);
    byId('height').value=format(4*Math.sqrt(variance))+' m';
    byId('period').value=variance?format(2*Math.PI/peak.omega)+' s':'—';
    wind.value=state.wind;
    byId('windValue').value=state.wind+' m/s';
    progress(wind);
  }
  function playback(){
    play.setAttribute('aria-pressed',String(playing));
    play.setAttribute('aria-label',playing?'Pause':'Lire');
    play.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+
      (playing?'M6 4h4v16H6zM14 4h4v16h-4z':'M6 4l14 8-14 8z')+'"/></svg>';
    if(!playing)scale=1;
    previous=undefined;
  }
  function select(){
    for(const button of document.querySelectorAll('[data-weather],[data-mode]')){
      const key=button.dataset.weather?'weather':'mode';
      button.setAttribute('aria-pressed',String(state[key]===button.dataset[key]));
    }
  }
  function draw(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h||gl.isContextLost())return;
    const ratio=Math.min(devicePixelRatio,1.8,Math.sqrt(2300000/(w*h)))*scale;
    const width=Math.max(1,Math.round(w*ratio)),height=Math.max(1,Math.round(h*ratio));
    if(canvas.width!==width||canvas.height!==height)renderer.setSize(width,height,false);
    ocean.render(state);
    frame.value=state.time;
    progress(frame);
    byId('seconds').value=format(state.time)+' s';
  }
  function animate(now){
    request=undefined;
    if(playing&&!document.hidden){
      if(previous!==undefined){
        const dt=(now-previous)/1000;
        slow=dt>.045?slow+1:0;
        fast=dt<.021?fast+1:0;
        if(slow>=4||fast>=60){
          scale=limit(scale+(slow>=4?-.15:.1),.55,1);
          slow=fast=0;
        }
        state.time=Math.min(30,state.time+Math.min(.15,dt));
      }
      previous=now;
      if(state.time>=30){playing=false;playback();}
    }
    draw();
    if(playing&&!document.hidden&&!gl.isContextLost())redraw();
  }
  function redraw(){
    request??=requestAnimationFrame(animate);
  }
  play.onclick=()=>{
    if(!playing&&state.time>=30)state.time=0;
    playing=!playing;playback();redraw();
  };
  byId('reset').onclick=()=>{
    Object.assign(state,defaults);playing=false;
    metrics();select();playback();redraw();
  };
  frame.oninput=()=>{
    state.time=frame.valueAsNumber;playing=false;playback();redraw();
  };
  wind.oninput=()=>{
    state.wind=wind.valueAsNumber;
    metrics();redraw();
  };
  for(const key of ['mode','weather']){
    for(const button of document.querySelectorAll('[data-'+key+']')){
      button.onclick=()=>{
        state[key]=button.dataset[key];previous=undefined;
        select();redraw();
      };
    }
  }
  function rotate(dx,dy){
    state.yaw=limit(state.yaw-.0035*dx,-1.1,1.1);
    state.pitch=limit(state.pitch+.0035*dy,-.45,.31);
    redraw();
  }
  canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
  let prev;
  canvas.addEventListener('gotpointercapture',e=>{prev=[e.clientX,e.clientY];});
  canvas.onpointermove=e=>{
    if(prev&&canvas.hasPointerCapture(e.pointerId)){
      rotate(e.clientX-prev[0],e.clientY-prev[1]);
      prev=[e.clientX,e.clientY];
    }
  };
  canvas.onkeydown=e=>{
    const change={ArrowLeft:[20,0],ArrowRight:[-20,0],ArrowUp:[0,20],ArrowDown:[0,-20]}[e.key];
    if(change){e.preventDefault();rotate(...change);}
  };
  byId('save').onclick=()=>{
    // Capture at full viewport resolution even after adaptive playback.
    const saved=scale;scale=1;
    draw();
    const link=document.createElement('a');
    link.download='this-3d-ocean-'+state.weather+'-'+state.mode+'.png';
    link.href=canvas.toDataURL('image/png');link.click();
    scale=saved;previous=undefined;
  };
  const observer=new ResizeObserver(redraw);
  observer.observe(canvas);
  document.addEventListener('visibilitychange',()=>{previous=undefined;redraw();});
  canvas.addEventListener('webglcontextrestored',redraw);
  window.addEventListener('pagehide',event=>{
    if(event.persisted)return;
    cancelAnimationFrame(request);observer.disconnect();ocean.dispose();renderer.dispose();
  });
  metrics();playback();select();redraw();
}
