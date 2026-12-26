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
  const measure=()=>Math.min(1920,Math.round(canvas.clientWidth*devicePixelRatio));
  let width=measure(),lastTick,lastYaw,lastPitch,lastDetail,lastShot;
  seek.max=flight.duration;
  function draw(force=false){
    const height=Math.round(width*9/16);
    const resized=width>0 && (width!==canvas.width || height!==canvas.height);
    if(resized)view.resize(width,height);
    if(seek.valueAsNumber!==Math.round(tick))seek.value=Math.round(tick);
    if(!running && !force && !resized && tick===lastTick && yaw===lastYaw &&
       pitch===lastPitch && detail===lastDetail)return;
    const shot=view.draw(tick,yaw,pitch,detail);
    if(shot!==lastShot){
      for(const [i,button] of buttons.entries())button.setAttribute('aria-pressed',String(shot===cuts[i].id));
    }
    if(detail!==lastDetail)inspect.setAttribute('aria-pressed',String(detail));
    if(Math.floor(tick/60)!==Math.floor(lastTick/60))$('#time').value=clock(tick)+' / '+clock(flight.duration);
    lastShot=shot;
    lastTick=tick;
    lastYaw=yaw;
    lastPitch=pitch;
    lastDetail=detail;
  }
  // Apply every input delta in order but render only its final state before paint.
  // Pausing keeps the same callback available for a pending seek or resize.
  function schedule(){
    request??=requestAnimationFrame(update);
  }
  function stop(){
    running=false;
    const label=tick>=flight.duration?'Rejouer':'Lecture';
    if(play.textContent!==label)play.textContent=label;
  }
  function update(now){
    request=undefined;
    if(!running){draw();return;}
    start??=now-tick*1000/60;
    tick=Math.min(flight.duration,(now-start)*.06);
    draw();
    if(tick===flight.duration)stop();
    else schedule();
  }
  play.onclick=()=>{
    if(running){stop();return;}
    if(tick>=flight.duration)tick=0;
    start=null;
    running=true;
    play.textContent='Pause';
    schedule();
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
  seek.oninput=()=>{tick=Number(seek.value);stop();schedule();};
  inspect.onclick=()=>{
    stop();
    detail=!detail;
    yaw=pitch=0;
    draw();
  };
  $('#home').onclick=()=>{reset();draw();};
  $('#save').onclick=()=>{
    stop();
    // The WebGL drawing buffer can be discarded between presentations.
    draw(true);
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
    schedule();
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
  const observer=new ResizeObserver(()=>{
    const next=measure();
    if(next>0 && next!==width){width=next;schedule();}
  });
  observer.observe(canvas);
  draw();
  for(const button of document.querySelectorAll('button,input'))button.disabled=false;
  $('main').classList.add('live');
  // The cloud atlas is a render target. A restored context would need a new
  // bake, so retain all three stills until the viewer reloads the scene.
  canvas.addEventListener('webglcontextlost',()=>{
    stop();
    cancelAnimationFrame(request);
    observer.disconnect();
    $('main').classList.remove('live');
    status.textContent='Rendu 3D interrompu. Recharge la page pour relancer la scène.';
  },{once:true});
  addEventListener('pagehide',event=>{
    stop();
    if(event.persisted)return;
    cancelAnimationFrame(request);
    observer.disconnect();
    view.dispose();
  });
}catch(error){
  view?.dispose();
  status.textContent='Trois captures du moteur. La vue interactive n’a pas pu démarrer.';
  console.error(error);
}
