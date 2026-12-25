import {createFlight,flight,cuts} from './flight.js';

const $=q=>document.querySelector(q);
const canvas=$('canvas'), play=$('#play'), seek=$('#seek'), inspect=$('#inspect'), status=$('#status');
const buttons=[...document.querySelectorAll('nav button')];
const clock=tick=>'00:'+String(Math.floor(tick/60)).padStart(2,'0');
const clamp=(x,limit)=>Math.max(-limit,Math.min(limit,x));
let view;
try{
  view=createFlight(canvas,{fine:Math.max(innerWidth,innerHeight)>920});
  let tick=0,yaw=0,pitch=0,detail=false,running=false,request,start;
  seek.max=flight.duration;
  function draw(){
    const shot=view.draw(tick,yaw,pitch,detail);
    for(const [i,button] of buttons.entries())button.setAttribute('aria-pressed',String(shot===cuts[i].id));
    inspect.setAttribute('aria-pressed',String(detail));
    seek.value=Math.round(tick);
    $('#time').value=clock(tick)+' / '+clock(flight.duration);
  }
  function resize(){
    const width=Math.min(1920,Math.round(canvas.clientWidth*devicePixelRatio));
    if(width>0)view.resize(width,Math.round(width*9/16));
    draw();
  }
  function stop(){
    running=false;
    cancelAnimationFrame(request);
    play.textContent=tick>=flight.duration?'Rejouer':'Lecture';
  }
  function update(now){
    start??=now-tick*1000/60;
    tick=Math.min(flight.duration,(now-start)*.06);
    draw();
    if(tick===flight.duration)stop();
    else request=requestAnimationFrame(update);
  }
  play.onclick=()=>{
    if(running){stop();return;}
    if(tick>=flight.duration)tick=0;
    start=null;
    running=true;
    play.textContent='Pause';
    request=requestAnimationFrame(update);
  };
  function reset(){
    yaw=pitch=0;
    detail=false;
  }
  buttons.forEach((button,i)=>button.onclick=()=>{
    reset();
    tick=cuts[i].start;
    stop();
    draw();
  });
  seek.oninput=()=>{tick=Number(seek.value);stop();draw();};
  inspect.onclick=()=>{
    stop();
    detail=!detail;
    yaw=pitch=0;
    draw();
  };
  $('#home').onclick=()=>{reset();draw();};
  $('#save').onclick=()=>{
    stop();
    draw();
    const link=document.createElement('a');
    link.download='orbite-'+Math.round(tick)+'.png';
    link.href=canvas.toDataURL('image/png');
    link.click();
  };
  let drag;
  function turn(x,y){
    stop();
    yaw+=x;
    pitch=clamp(pitch+y,.98);
    draw();
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
    stop();
  };
  canvas.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return;
    turn((drag.x-e.clientX)*2.8/canvas.clientWidth,(drag.y-e.clientY)*1.6/canvas.clientHeight);
    drag.x=e.clientX;
    drag.y=e.clientY;
  };
  canvas.onlostpointercapture=()=>{drag=undefined;};
  canvas.onkeydown=e=>{
    const key=e.key;
    if(key===' ')play.click();
    else if(key==='Home')$('#home').click();
    else if(key==='ArrowLeft'||key==='ArrowRight')turn(key==='ArrowLeft'?-.06:.06,0);
    else if(key==='ArrowUp'||key==='ArrowDown')turn(0,key==='ArrowUp'?-.06:.06);
    else return;
    e.preventDefault();
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  const observer=new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  for(const button of document.querySelectorAll('button,input'))button.disabled=false;
  status.textContent='';
  addEventListener('pagehide',event=>{
    stop();
    if(event.persisted)return;
    observer.disconnect();
    view.dispose();
  });
}catch(error){
  view?.dispose();
  status.textContent='Rendu indisponible. Vérifie que WebGL 2 est actif dans ton navigateur.';
  console.error(error);
}
