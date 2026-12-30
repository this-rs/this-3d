import {Matrix3,Matrix4,PerspectiveCamera} from 'three';
import {createOrbit} from './orbit.js';
import {worldFrame,globalHeight} from './world.js';
import {landing} from './software-walk.js';
import {atlasRoute,sceneStart} from './scene-start.js';
import {smooth} from '../../presentation/planet-rings.js';
import {fov,radius,orbitHeight,cloudFloor,eyeHeight,route as flightRoute} from './site.js';
import {planetKernel} from './planet-kernel.js';
import {explanation} from './render-support.js';
import {weatherClock} from './weather-clock.js';
import {installPlanet} from './software-surface.js';
import {softwareRenderer} from './software-renderer.js';
import {solarAtTime} from '../../src/solar-position.js';
import {lunarSky} from '../../src/lunar-sky.js';
import {updateMoonLink} from './lunar-panel.js';
import {sightline} from './observations.js';
import {nightFrame} from '../../src/stellar-atlas.js';
import {lightSpectrum} from '../../src/light-spectrum.js';
import {openOcean} from '../../src/ocean.js';
import {waterMoon} from './water-moon.js';

// Four independent views meet at the optical axis. Keep the last complete
// image visible until all its replacements are ready, including on resize.
// At most one frame is outstanding. Input never queues stale camera poses.
function compositor(context,ready){
  const workers=[],buffers=[];
  let planet;
  if(typeof __NADIR_PLANET__!=='undefined'){
    const raw=atob(__NADIR_PLANET__);
    planet=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)planet[i]=raw.charCodeAt(i);
  }
  let url,local,active,left,timer;
  function stop(){
    for(const worker of workers)worker.terminate();
    workers.length=0;
    if(url)URL.revokeObjectURL(url);
    url=undefined;
    clearTimeout(timer);
  }
  function finish(){
    clearTimeout(timer);
    const {canvas}=context,{width:w,height:h}=active;
    if(canvas.width!==2*w||canvas.height!==2*h){
      canvas.width=2*w;
      canvas.height=2*h;
    }
    for(let id=0;id<4;id++){
      const image=new ImageData(new Uint8ClampedArray(buffers[id]),w,h);
      context.putImageData(image,(id&1)*w,(id>>1)*h);
    }
    const view=active;
    active=undefined;
    ready(view);
  }
  function synchronous(){
    if(!local&&planet)installPlanet(planet);
    local??=softwareRenderer();
    for(let id=0;id<4;id++)buffers[id]=local(active,id,buffers[id]);
    finish();
  }
  function recover(){
    if(!workers.length)return;
    stop();
    if(active)timer=setTimeout(synchronous);
  }
  if(typeof __NADIR_SKY_WORKER__!=='undefined'){
    try{
      url=URL.createObjectURL(new Blob([__NADIR_SKY_WORKER__],{type:'text/javascript'}));
      for(let id=0;id<4;id++){
        const worker=new Worker(url);
        workers.push(worker);
        if(planet)worker.postMessage({planet});
        worker.onerror=worker.onmessageerror=recover;
        worker.onmessage=({data})=>{
          if(worker!==workers[id])return;
          buffers[id]=data.pixels;
          if(!--left)finish();
        };
      }
    }catch{stop();}
  }
  return {
    stop,
    get busy(){return !!active;},
    draw(view){
      active=view;
      if(!workers.length){timer=setTimeout(synchronous);return;}
      left=4;
      timer=setTimeout(recover,8000);
      try{
        workers.forEach((worker,id)=>{
          const buffer=buffers[id];
          worker.postMessage({id,view,buffer},buffer?[buffer]:[]);
        });
      }catch{recover();}
    },
  };
}

const logRange=Math.log(orbitHeight/eyeHeight);
const level=metres=>Math.log(orbitHeight/metres)/logRange;
const altitudeAt=zoom=>zoom===1?eyeHeight:orbitHeight*Math.exp(-logRange*zoom);
const clamp=t=>Math.min(1,Math.max(0,t));
const distance=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1});
function coordinate(angle,positive,negative,digits){
  return Math.abs(angle).toFixed(digits)+'° '+(angle<0?negative:positive);
}

function heightLabel(metres){
  return metres<1000?distance.format(metres)+' m':distance.format(metres/1000)+' km';
}

// The WebGL path eases both ends of a flight. Convert through metres,
// otherwise the same slider fraction can put the eye kilometres away.
export function resumeFlight(orbit,site,pose){
  const frame=worldFrame(pose.lat??site.lat,pose.lon??site.lon);
  const progress=clamp(pose.progress??0);
  const zoom=progress===1?1:clamp(level(flightRoute(progress).clearance));
  orbit.focus(frame);
  // Only the orbital part of flight.js rotates the geographic frame.
  // Restoring just latitude and longitude there would lose the roll.
  const q=pose.orbit;
  if(progress<=.11&&q?.length===4&&q.every(Number.isFinite)&&Math.hypot(...q)>0)
    orbit.pose.fromArray(q).normalize();
  if(altitudeAt(zoom)>=1600)return {zoom};
  const pitch=flightRoute(1).pitch+(pose.pitch??0);
  const visit=landing(frame,frame.basis,{x:pose.x,z:pose.z,yaw:pose.yaw,
    pitch:Math.max(-1.54,Math.min(1.48,pitch))});
  return {zoom,visit};
}

// Keep orbit, inertial drag and the atmospheric clock independent of
// rasterisation. Only this reduced renderer uses adaptive sampling.
export function startSoftwareFlight(error,site,pose,{solarHour=7.6,solarDay=172,seaState='auto'}={}){
  const solar=solarAtTime(solarHour,solarDay);
  const lunarSea=waterMoon(solarDay,solarHour,solar,seaState);
  const main=document.querySelector('main');
  const root=document.querySelector('#software-flight').content.firstElementChild.cloneNode(true);
  const $=selector=>root.querySelector(selector);
  const canvas=$('canvas'),context=canvas.getContext('2d',{alpha:false});
  if(!context)return false;
  canvas.dataset.terrain=planetKernel?'rust-wasm':'js';
  $('.ff-logo').append(main.querySelector('.brand svg').cloneNode(true));
  const mode=$('.ff-mode summary'),reason=$('#ff-reason');
  if(planetKernel)mode.textContent='Local · relief Rust/WASM';
  reason.textContent=pose?'Le calcul se poursuit sur cet appareil.':explanation(error);
  $('.ff-mode div').replaceChildren(reason,
    ' Le rendu Canvas simplifié permet de survoler le globe et de marcher en vue subjective. Sur l’eau, la caméra reste en surface. Les personnages et la plongée demandent WebGL 2. ',
    $('#ff-retry'));
  $('#ff-retry').onclick=()=>{
    if(previous){
      const {lat,lon}=previous.location;
      const hash=(previous.landed?'#sol=':'#monde=')+lat.toFixed(7)+','+lon.toFixed(7);
      history.replaceState(null,'',hash);
    }
    const url=new URL(location.href);
    if(url.searchParams.get('rendu')==='local'){
      url.searchParams.delete('rendu');
      history.replaceState(null,'',url);
    }
    location.reload();
  };
  const home=worldFrame(),orbit=createOrbit(home),camera=new PerspectiveCamera();
  const axes=new Matrix3(),rotation=new Matrix4();
  const slider=$('#ff-zoom'),travel=$('#ff-travel'),weather=$('#ff-weather');
  const groundButton=$('#ff-ground'),options=new URLSearchParams(location.search);
  const startTime=Number(options.get('meteo'));
  const epoch=startTime>=0&&startTime<=604800?startTime:0;
  const clock=weatherClock(performance.now());
  let chart,sea='lake',target='lune',waveTime=0,lastWave;
  const keys=new Set(),stick=$('#ff-stick'),help=$('.ff-help'),flightHelp=help.textContent;
  let visit,lastStep,walking=false,stickId,forward=0,right=0;
  let zoom=0,flight,aspect,lastChange=0,previous,lastDraw=-Infinity,lens=false;
  let frames=0,since,raf,wake,ended=false;
  const renderer=compositor(context,view=>{
    const now=performance.now();
    if(planetKernel&&mode.textContent!=='Local · relief Rust/WASM')mode.textContent='Local · relief Rust/WASM';
    const {lat,lon}=view.location,digits=view.landed?6:3;
    $('#ff-coords').textContent=coordinate(lat,'N','S',digits)+'  ·  '+coordinate(lon,'E','O',digits);
    $('#ff-height').textContent=heightLabel(view.floor);
    root.dataset.view=view.landed?'ground':view.ground?'approach':'flight';
    const visible=view.landed&&view.sky.moon[1]>=0;
    groundButton.textContent=view.lens?'16× ✕':visible?'Lune':'Sol';
    groundButton.title=view.lens?'Quitter la lunette':visible?'Observer la Lune à la lunette (16×)':'Explorer à pied au centre de la vue';
    $('#ff-busy').hidden=true;
    if(!view.moving&&(!clock.running||!animated(view))){
      $('#ff-fps').textContent='Fixe';
      since=undefined;
    }else if(!since||now-since>3500){
      since=now;frames=0;
      $('#ff-fps').textContent='—';
    }else{
      frames++;
      if(now-since>900){
        $('#ff-fps').textContent=distance.format(frames*1000/(now-since))+' i/s';
        frames=0;since=now;
      }
    }
    schedule();
  });
  function project(){
    aspect=canvas.clientWidth/Math.max(1,canvas.clientHeight)||1;
    camera.aspect=aspect;
    camera.zoom=lens?16:1;
    camera.fov=aspect>=.85?fov:360/Math.PI*Math.atan(Math.tan(fov*Math.PI/360)*.85/aspect);
    camera.updateProjectionMatrix();
    const altitude=altitudeAt(zoom);
    // Also update the spherical view during the overlap. In particular
    // the two passes must agree after a turn or walk on the ground.
    if(visit&&altitude>1100&&visit.dirty){
      const {lat,lon}=visit.location();
      orbit.focus(worldFrame(lat,lon));
      // Retain the heading when leaving a site, including after walking.
      rotation.makeRotationY(-visit.view(altitude).yaw);
      orbit.pose.multiply(camera.quaternion.setFromRotationMatrix(rotation)).normalize();
      visit.dirty=false;
    }
    if(altitude>=1600)visit=undefined;
    const basis=axes.setFromMatrix4(rotation.makeRotationFromQuaternion(orbit.pose)).toArray();
    const center=home.location(basis[3],basis[4],basis[5]);
    if(!visit&&altitude<1600){
      orbit.stop();
      visit=landing(center,basis);
    }
    const ground=visit?.view(altitude);
    const terrain=altitude<9000&&!ground?Math.max(0,globalHeight(basis[3],basis[4],basis[5],false)):0;
    const floor=ground?.y??altitude+terrain*clamp((9000-altitude)/7400)**2;
    camera.position.set(0,floor,0);
    orbit.project(camera);
    return {floor,basis,altitude,ground,groundWeight:smooth((1600-altitude)/500),
      location:visit?.location()??center,landed:zoom===1};
  }
  function clearMotion(){
    keys.clear();
    visit?.stop();
    stickId=undefined;
    forward=right=0;
    stick.firstElementChild.style.transform='';
    lastStep=undefined;
  }
  function advance(now){
    const dt=Math.max(0,Math.min(.1,(now-(lastStep??now))*.001));
    lastStep=now;
    const down=(...k)=>Number(k.some(key=>keys.has(key)));
    const turn=down('arrowright')-down('arrowleft');
    if(turn)visit.turn(turn*dt*1.65,0);
    visit.walk({
      forward:forward+down('z','w','arrowup')-down('s','arrowdown'),
      right:right+down('d')-down('q','a'),
      sprint:!!down('e'),run:down('shift')||clamp((Math.hypot(forward,right)-.8)*5),
    },dt);
  }
  const animated=v=>v.floor>cloudFloor||v.groundWeight>0||
    (v.floor<=v.altitude&&lunarSea.power>0&&previous?.sky.moon[1]>0&&previous.sky.sun[1]<.025);
  function schedule(){
    clearTimeout(wake);
    if(!ended&&!document.hidden)raf??=requestAnimationFrame(step);
  }
  function step(now){
    raf=undefined;
    if(ended||document.hidden)return;
    orbit.tick(now);
    if(flight){
      const t=clamp((now-flight.start)/flight.duration);
      zoom=t>=1?flight.to:flight.from+(flight.to-flight.from)*t;
      if(t>=1)flight=undefined;
    }
    const view=project(),{altitude,ground,landed}=view;
    if(landed!==walking){
      clearMotion();
      walking=landed;
      stick.hidden=!walking;
      $('.ff-target').style.display=walking?'none':'';
      help.textContent=walking?'ZQSD / WASD ou joystick · Maj pour courir · E pour sprinter · Glisse pour regarder':flightHelp;
    }
    const active=walking&&(keys.size||stickId!==undefined||visit.coasting||visit.recovering);
    if(active)advance(now);
    else lastStep=undefined;
    if(active){
      view.ground=visit.view(altitude);
      view.floor=view.ground.y;
      view.location=visit.location();
    }
    const position=Math.round(10000*zoom);
    if(position!==slider.valueAsNumber){
      slider.value=String(position);
    }
    if(!previous||altitude!==previous.altitude||view.floor!==previous.floor){
      slider.style.setProperty('--done',100*zoom+'%');
      slider.setAttribute('aria-valuetext',heightLabel(view.floor));
    }
    const label=flight?'Pause':landed?'Remonter':'Descendre';
    if(travel.textContent!==label)travel.textContent=label;
    const changed=!previous||previous.lens!==lens||previous.version!==orbit.version||previous.floor!==view.floor||
      previous.aspect!==aspect||previous.landed!==landed||previous.altitude!==altitude||
      (ground&&['x','z','yaw','pitch'].some(k=>previous.ground?.[k]!==view.ground[k]));
    if(changed)lastChange=now;
    const moving=!!flight||orbit.active||now-lastChange<215;
    const time=epoch+clock.at(now);
    if(!renderer.busy&&(changed||previous.moving!==moving||
        (animated(view)&&time!==previous.time&&(!clock.running||now-lastDraw>=185)))){
      // Rotation and release share the same orbital pixel grid. Only
      // closer views have a separate interactive and settled budget.
      const far=smooth((altitude-2200000)/8500000);
      const near=ground?740000:560000;
      const still=near+far*(1120000-near);
      const live=ground?198000:131000;
      const budget=moving?live+far*(1120000-live):still;
      const extent=canvas.clientHeight*devicePixelRatio;
      const scale=Math.min(Math.sqrt(budget/aspect),extent);
      const height=Math.max(2,2*Math.round(scale/4)),width=Math.max(2,2*Math.round(scale*aspect/4));
      const focal=height*camera.projectionMatrix.elements[5];
      const fixedHeight=Math.max(2,2*Math.round(Math.min(Math.sqrt(still/aspect),extent)/4));
      const reference=fixedHeight*camera.projectionMatrix.elements[5];
      // Ground rays are in the visit's fixed tangent chart. In flight
      // they rotate with the camera, including the roll of the globe.
      if(ground&&(chart?.lat!==ground.lat||chart?.lon!==ground.lon)){
        chart=worldFrame(ground.lat,ground.lon);
        sea=openOcean(chart)?(seaState==='auto'?'swell':seaState):'lake';
      }
      if(clock.running&&lastWave!==undefined)waveTime+=(now-lastWave)*.001;
      lastWave=now;
      const basis=ground?chart.basis:view.basis;
      const sky=lunarSky(solarDay,solarHour,basis,solar);
      sky.night=nightFrame(solarDay,solarHour,basis,solar);
      sky.spectrum=lightSpectrum(sky);
      if(previous&&previous.lens!==lens)updateMoonLink(lens,target);
      previous={...view,solar,sky,lens,width,height,focal,reference,time,version:orbit.version,aspect,moving,
        sea:ground?sea:'lake',waveTime,lunarSea};
      lastDraw=now;
      renderer.draw(previous);
    }
    if(flight||orbit.active||active)schedule();
    else if(!renderer.busy){
      if(moving)wake=setTimeout(schedule,Math.max(1,lastChange+215-now));
      else if(clock.running&&animated(view))wake=setTimeout(schedule,Math.max(1,lastDraw+185-now));
    }
  }
  function seek(t){
    lens=false;
    flight=undefined;
    orbit.stop();
    zoom=clamp(t);
    schedule();
  }
  function fly(){
    lens=false;
    orbit.stop();
    if(flight)flight=undefined;
    else{
      const to=zoom===1?level(15500):1;
      flight={start:performance.now(),from:zoom,to,duration:Math.max(2500,Math.abs(zoom-to)*22000)};
    }
    schedule();
  }
  function reset(){
    visit=undefined;
    clearMotion();
    orbit.focus();
    seek(0);
  }
  $('#ff-home').onclick=reset;
  $('#ff-orbit').onclick=()=>seek(0);
  $('#ff-clouds').onclick=()=>seek(level(13200));
  groundButton.onclick=()=>{
    if(zoom!==1||!visit||lens||flight){seek(1);return;}
    clearMotion();
    const {lat,lon}=visit.view(eyeHeight);
    target='lune';
    lens=visit.aimMoon(lunarSky(solarDay,solarHour,worldFrame(lat,lon).basis,solar).moon);
    schedule();
  };
  travel.onclick=fly;
  for(const button of root.querySelectorAll('.ff-bar button,#ff-home'))
    button.addEventListener('click',()=>canvas.focus({preventScroll:true}));
  slider.oninput=()=>seek(slider.valueAsNumber/10000);
  weather.onchange=()=>{
    lastWave=performance.now();
    clock.setRate(Number(weather.value),performance.now());
    if(!clock.running)$('#ff-fps').textContent='Fixe';
    schedule();
  };
  canvas.addEventListener('wheel',e=>{
    if(e.ctrlKey)return;
    e.preventDefault();
    const scale=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1;
    seek(zoom+e.deltaY*scale/6800);
  },{passive:false});
  const pointers=new Map();
  function point(e){
    return {x:e.clientX,y:e.clientY,t:e.timeStamp};
  }
  function span(){
    const [a,b]=pointers.values();
    return Math.max(8,Math.hypot(a.x-b.x,a.y-b.y));
  }
  function drag(method,p){
    if(visit)return;
    orbit[method](2*p.x/canvas.clientWidth-1,1-2*p.y/canvas.clientHeight,p.t);
  }
  let tap;
  canvas.onpointerdown=e=>{
    if(e.button!==0||pointers.size>=2)return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,point(e));
    flight=undefined;
    project();
    if(pointers.size===1)drag('press',tap=point(e));
    else{orbit.stop();tap=undefined;}
    schedule();
  };
  canvas.onpointermove=e=>{
    if(!pointers.has(e.pointerId))return;
    const last=pointers.get(e.pointerId);
    const before=pointers.size===2?span():0;
    pointers.set(e.pointerId,point(e));
    if(before)seek(zoom+Math.log(span()/before)/logRange);
    else{
      if(tap&&Math.hypot(tap.x-e.clientX,tap.y-e.clientY)>5)tap=undefined;
      if(visit){
        lens=false;
        const scale=2.3/Math.max(260,canvas.clientHeight);
        visit.turn(scale*(e.clientX-last.x),scale*(e.clientY-last.y));
      }else drag('move',point(e));
      schedule();
    }
  };
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(!pointers.delete(e.pointerId))return;
    if(pointers.size)drag('press',pointers.values().next().value);
    else if(visit||e.type!=='pointerup')orbit.stop();
    else if(tap&&e.timeStamp-tap.t<350){
      const u=(2*e.clientX/canvas.clientWidth-1)/camera.projectionMatrix.elements[0];
      const v=(2*e.clientY/canvas.clientHeight-1)/camera.projectionMatrix.elements[5];
      if((u*u+v*v)*((1+camera.position.y/radius)**2-1)<=1)orbit.move(0,0,e.timeStamp);
      orbit.stop();
    }else orbit.release(e.timeStamp);
    tap=undefined;
    schedule();
  };
  stick.onpointerdown=e=>{
    if(stickId!==undefined)return;
    lens=false;
    stick.setPointerCapture(stickId=e.pointerId);
    stick.onpointermove(e);
  };
  stick.onpointermove=e=>{
    if(e.pointerId!==stickId)return;
    const box=stick.getBoundingClientRect();
    const x=e.clientX-box.x-box.width/2,z=e.clientY-box.y-box.height/2;
    const r=box.width*.36,d=Math.max(r,Math.hypot(x,z));
    right=x/d;forward=-z/d;
    stick.firstElementChild.style.transform='translate('+r*right+'px,'+(-r*forward)+'px)';
    schedule();
  };
  stick.onlostpointercapture=stick.onpointerup=stick.onpointercancel=e=>{
    if(e.pointerId!==stickId)return;
    stickId=undefined;
    forward=right=0;
    stick.firstElementChild.style.transform='';
    schedule();
  };
  addEventListener('blur',clearMotion);
  addEventListener('keyup',e=>{keys.delete(e.key.toLowerCase());schedule();});
  addEventListener('keydown',e=>{
    if(ended||e.altKey||e.ctrlKey||e.metaKey)return;
    const key=e.key.toLowerCase();
    if(walking&&(['z','w','s','a','q','d','shift','e'].includes(key)||
      key.startsWith('arrow')&&!e.target.matches('input,select'))){
      lens=false;
      keys.add(key);
      e.preventDefault();
      schedule();
      return;
    }
    if(e.target.matches('input,select,button'))return;
    const angle=Math.min(.18,camera.position.y/radius*.12);
    switch(e.key){
      case 'ArrowLeft': orbit.turn(-angle,0);break;
      case 'ArrowRight': orbit.turn(angle,0);break;
      case 'ArrowUp': orbit.turn(0,angle);break;
      case 'ArrowDown': orbit.turn(0,-angle);break;
      case '+': case '=': case 'PageDown': seek(zoom+.03);break;
      case '-': case 'PageUp': seek(zoom-.03);break;
      case 'Home':reset();break;
      case ' ':if(!e.repeat)fly();break;
      case 'Escape':seek(zoom);break;
      default:return;
    }
    e.preventDefault();
    schedule();
  });
  addEventListener('resize',()=>{previous=undefined;schedule();});
  addEventListener('pagehide',e=>{
    if(!e.persisted){ended=true;cancelAnimationFrame(raf);clearTimeout(wake);renderer.stop();}
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){clearMotion();flight=undefined;orbit.stop();pointers.clear();}
    else schedule();
  });
  function navigate(initial){
    const hash=location.hash;
    const route=atlasRoute.exec(hash);
    let frame=initial?worldFrame(site.lat,site.lon):home;
    if(hash==='#neige')frame=worldFrame(-49,-20.5);
    if(route&&Math.abs(Number(route[2]))<=90&&Math.abs(Number(route[3]))<=180)
      frame=worldFrame(Number(route[2]),Number(route[3]));
    clearMotion();
    visit=undefined;
    orbit.focus(frame);
    seek(route?.[1]==='sol'||hash==='#sol'||hash==='#horizon'||hash==='#neige'?1:0);
    if(route?.[1]==='vol'){
      // Share a paused WebGL observation at its actual altitude rather
      // than jumping back to orbit on a software-only device.
      if(route[4])seek(level(flightRoute(Number(route[4])).clearance));
      else fly();
    }
    if(hash==='#horizon'){
      const start=sceneStart(hash);
      visit=landing(frame,frame.basis,{...start,pitch:flightRoute(1).pitch+start.pitch});
    }
    target=new URLSearchParams(location.search).get('viser');
    if(zoom===1&&target){
      visit??=landing(frame,frame.basis);
      const ray=sightline(target,solarDay,solarHour,frame.basis,lunarSky(solarDay,solarHour,frame.basis,solar),solar);
      lens=!!ray&&visit.aimMoon(ray);
    }
    if(hash==='#meteo'){
      seek(level(13200));
      weather.value='30';weather.onchange();
    }else if(/^#(traversee-nuage|nuages)(=|$)/.test(hash)){
      seek(level(15000));fly();
    }
    project();
  }
  main.replaceWith(root);
  // The URL still describes the initial destination. A relay handoff
  // instead starts at the last displayed position, paused and at rest.
  if(pose){
    const resumed=resumeFlight(orbit,site,pose);
    visit=resumed.visit;
    seek(resumed.zoom);
    project();
  }else navigate(true);
  addEventListener('hashchange',()=>navigate(false));
  return true;
}
