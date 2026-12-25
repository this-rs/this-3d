import * as THREE from 'three';
import {createOceanView} from '../../presentation/ocean.js';
import {cruise} from '../../presentation/sea-trail.js';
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
  const wind=byId('wind'),clarity=byId('clarity'),frame=byId('frame'),play=byId('play');
  const noMist=byId('noMist'),viewHint=byId('viewHint');
  const boat=byId('boat'),boatSpeed=byId('boatSpeed'),slowdown=byId('slowdown');
  const defaults={weather:'sunset',mode:'beauty',wind:10,clarity:.82,atmosphere:1,time:2,yaw:0,pitch:-.06,
    boat:false,boatSpeed:7,boatCourse:undefined,cameraHeight:2.7};
  const shoals={...defaults,weather:'day',wind:3,clarity:1,time:4.7,pitch:-.39};
  const crests={...defaults,weather:'day',wind:16,time:3.75,pitch:-.18};
  const motorboat={...defaults,boat:true,weather:'day',wind:5,clarity:.62,time:0,pitch:-.23,cameraHeight:3.38};
  const reflections={...motorboat,wind:0,boatSpeed:0,clarity:.90,pitch:-.121,cameraHeight:2.54,yaw:-.265};
  // Keep the entire manoeuvre reproducible when seeking or replaying at a
  // different frame rate. The speed slider replaces the log on manual edits.
  const stopCourse=[{time:0,speed:8}];
  for(let i=1;i<=36;i++)stopCourse.push({time:2.5+i/24,speed:4+4*Math.cos(Math.PI*i/36)});
  const stopping={...motorboat,wind:0,boatSpeed:8,boatCourse:stopCourse,pitch:-.41,cameraHeight:4.46};
  const state={...defaults};
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let playing=!reducedMotion.matches;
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
  function showClarity(){
    clarity.value=Math.round(100*state.clarity);
    byId('clarityValue').value=clarity.value+' %';
    progress(clarity);
  }
  function showSpeed(){
    boatSpeed.value=state.boatSpeed;
    const speed=format(state.boatSpeed,Number.isInteger(state.boatSpeed)?0:1)+' m/s';
    byId('boatSpeedValue').value=speed;
    boatSpeed.setAttribute('aria-valuetext',state.boatSpeed===0?'Moteur arrêté':speed);
    progress(boatSpeed);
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
    noMist.setAttribute('aria-pressed',String(state.atmosphere===0));
    boat.setAttribute('aria-pressed',String(state.boat));
    boat.title=state.boat?'Retirer la vedette en gardant la scène':'Voir la vedette et son sillage';
    byId('motor').hidden=!state.boat;
    slowdown.hidden=!state.boat;
    for(const button of document.querySelectorAll('[data-weather],[data-mode]')){
      const key=button.dataset.weather?'weather':'mode';
      const selected=state[key]===button.dataset[key];
      button.setAttribute('aria-pressed',String(selected));
      if(selected&&key==='mode')viewHint.textContent=button.title;
    }
  }
  function draw(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h||gl.isContextLost())return;
    const ratio=Math.min(devicePixelRatio,1.8,Math.sqrt(2300000/(w*h)))*scale;
    const width=Math.max(1,Math.round(w*ratio)),height=Math.max(1,Math.round(h*ratio));
    if(canvas.width!==width||canvas.height!==height)renderer.setSize(width,height,false);
    ocean.render(state.boat?{...state,boatOrbit:state.yaw,yaw:0}:state);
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
        const step=Math.min(30-state.time,.15,dt);
        state.time+=step;
        syncSpeed();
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
    if(!playing&&state.time>=30){state.time=0;syncSpeed();}
    playing=!playing;playback();redraw();
  };
  function preset(values,autoplay=values.boat){
    Object.assign(state,values);
    if(values.boat&&!values.boatCourse)state.boatCourse=[{time:0,speed:values.boatSpeed}];
    playing=autoplay&&!reducedMotion.matches;
    scale=1;
    slow=fast=0;
    metrics();showClarity();showSpeed();select();playback();redraw();
  }
  byId('reset').onclick=()=>preset(defaults);
  byId('shoals').onclick=()=>preset(shoals);
  byId('crests').onclick=()=>preset(crests);
  byId('reflections').onclick=()=>preset(reflections,false);
  slowdown.onclick=()=>preset(stopping);
  boat.onclick=()=>{
    if(!state.boat)return preset(motorboat);
    state.boat=false;
    state.yaw=limit(state.yaw,-1.1,1.1);
    state.boatCourse=undefined;
    previous=undefined;
    select();redraw();
  };
  noMist.onclick=()=>{
    state.atmosphere=state.atmosphere===0?1:0;
    previous=undefined;
    select();redraw();
  };
  frame.oninput=()=>{
    state.time=frame.valueAsNumber;
    syncSpeed();
    playing=false;playback();redraw();
  };
  wind.oninput=()=>{
    state.wind=wind.valueAsNumber;
    metrics();redraw();
  };
  clarity.oninput=()=>{
    state.clarity=clarity.valueAsNumber/100;
    showClarity();redraw();
  };
  function syncSpeed(){
    if(!state.boat)return;
    const {speed}=cruise(state.time,state.boatSpeed,state.boatCourse);
    if(speed!==state.boatSpeed){state.boatSpeed=speed;showSpeed();}
  }
  boatSpeed.oninput=()=>{
    if(!state.boat)return;
    state.boatSpeed=boatSpeed.valueAsNumber;
    state.boatCourse=state.boatCourse.filter(entry=>entry.time<state.time);
    state.boatCourse.push({time:state.time,speed:state.boatSpeed});
    showSpeed();redraw();
  };
  for(const key of ['mode','weather']){
    for(const button of document.querySelectorAll('[data-'+key+']')){
      button.onclick=()=>{
        state[key]=button.dataset[key];previous=undefined;
        select();redraw();
      };
    }
  }
  // Keep the preset's eye height on horizontal orbits. Only a change
  // in downward tilt raises or lowers the camera to reveal the wake.
  const rise=pitch=>6*Math.max(0,motorboat.pitch-pitch);
  function rotate(dx,dy){
    const heading=state.yaw-.0035*dx;
    state.yaw=state.boat?heading%(2*Math.PI):limit(heading,-1.1,1.1);
    const pitch=limit(state.pitch+.0035*dy,-.45,.31);
    if(state.boat)state.cameraHeight+=rise(pitch)-rise(state.pitch);
    state.pitch=pitch;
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
    link.download='this-3d-ocean-'+(state.boat?'vedette-':'')+state.weather+'-'+state.mode+'.png';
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
  metrics();showClarity();playback();select();redraw();
}
