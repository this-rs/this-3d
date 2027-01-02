import {capacityOptions} from './exertion.js';
import {createLookBuffer} from './relay-look.js';
import {sceneStart} from './scene-start.js';
import {fetchFrame} from './relay-request.js';
import {planetKernel} from './planet-kernel.js';
import {PerspectiveCamera,Vector3} from 'three';
import {createOrbit} from './orbit.js';
import {worldFrame} from './world.js';
import {route,fov,duration} from './site.js';
import {weatherClock} from './weather-clock.js';
import {relayFrame,relaySize,presentFrame} from './relay-policy.js';

const clamp=(x,low=-1,high=1)=>Math.min(high,Math.max(low,x));
const home=worldFrame();

// A thin input/display client. No terrain samples or alternative shaders.
// Only one lossless frame may be in flight, even during a long drag.
export function startRelay(site,destination,local,reason=''){
  const capacity=capacityOptions(new URLSearchParams(location.search));
  const main=document.querySelector('main');
  const root=document.querySelector('#software-flight').content.firstElementChild.cloneNode(true);
  const $=q=>root.querySelector(q);
  const canvas=$('canvas'),ctx=canvas.getContext('2d',{alpha:false});
  const buffer=createLookBuffer(canvas);
  const busy=$('#ff-busy'),zoom=$('#ff-zoom'),travel=$('#ff-travel'),stick=$('#ff-stick');
  $('.ff-logo').append(main.querySelector('.brand svg').cloneNode(true));
  $('.ff-mode summary').textContent='WebGL 2 · Distant';
  const retry=$('#ff-retry');
  retry.onclick=()=>location.reload();
  const settings=$('.ff-mode div');
  settings.replaceChildren(reason+' Le relais calcule la scène en WebGL 2 jusqu’à 1 920 × 1 080 px. Animer actualise la scène au repos. En vue subjective à l’arrêt, le regard utilise les bords de la dernière image pendant le calcul. L’aperçu 480 px est facultatif et réduit les détails en mouvement. ',retry);
  const localLabel=planetKernel?'relief Rust/WASM':'relief JavaScript';
  function localButton(){
    const b=document.createElement('button');
    b.textContent='Vue simplifiée (Canvas)';
    b.onclick=()=>{
      const pose=confirmed??{...target(),progress,orbit:orbit.pose.toArray(),yaw,pitch};
      if(local(pose))dispose();
    };
    return b;
  }
  $('.ff-mode div').append(' Exploration simplifiée en vue subjective avec '+localLabel+'. ',localButton());
  const controls=document.createElement('div');
  controls.className='relay-controls';
  function button(label,click){
    const b=document.createElement('button');
    b.textContent=label;b.onclick=click;controls.append(b);return b;
  }
  // Older links included navigation=1 even when the viewer had never
  // chosen a lower resolution. Only accept that choice in the open UI.
  let progressive=false;
  let animation=false,software=false,coasting=false,refine=false,interaction=false;
  const motion=button('Animer',()=>{
    animation=!animation;
    motion.textContent=animation?'Pause':'Animer';
    motion.ariaPressed=String(animation);
    if(animation)dirty=true;
  });
  motion.ariaPressed='false';
  const quality=button('',()=>{
    progressive=!progressive;
    displayMode();
    if(!progressive&&refine)dirty=true;
    $('.ff-mode').open=false;
    canvas.focus({preventScroll:true});
  });
  settings.append(quality);
  quality.title='Activer ou désactiver les aperçus réduits pendant les déplacements';
  motion.title='Animer la scène même sans interaction. Sur un serveur lent, le calcul peut retarder la prochaine commande.';
  function displayMode(){
    const text=progressive?'Désactiver l’aperçu 480 px':'Autoriser l’aperçu 480 px';
    if(quality.textContent!==text)quality.textContent=text;
    quality.ariaPressed=String(progressive);
    motion.hidden=quality.hidden=!software;
  }
  displayMode();
  const person=button('Vue · V',()=>{third=!third;dirty=true;});
  button('Nage',()=>reset(home,'#plongee',1));
  const places=document.createElement('select');
  places.setAttribute('aria-label','Choisir une vue');
  for(const [name,hash] of [['Vues',''],['Orbite','#monde'],['Sentier','#sentier'],['Randonnée','#sol'],['Lac','#lac'],
    ['Nage rapprochée','#nage'],['Rive','#rive'],['Horizon','#horizon'],['Sous-bois','#foret'],
    ['Flore','#flore'],['Île','#ile'],['Sable','#sable'],['Neige','#neige']])
    places.add(new Option(name,hash));
  places.onchange=()=>{
    const hash=places.value;
    places.selectedIndex=0;
    places.blur();
    if(hash===location.hash)routeTo(destination());
    else if(hash)location.hash=hash;
  };
  $('.ff-top').insertBefore(places,$('.ff-weather'));
  const dive=button('Plonger',()=>{}),rise=button('Remonter',()=>{});
  root.append(controls);
  main.replaceWith(root);

  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const orbit=createOrbit(home),camera=new PerspectiveCamera(),up=new Vector3();
  const keys=new Set(),pointers=new Map(),start=performance.now(),weather=weatherClock(start);
  let progress=0,flight=0,yaw=0,pitch=0,third=false,swim=false,generation=0;
  let scene,flightYaw=0,flightPitch=0;
  let previous=start,dirty=true,pending=false,ready=false,failed=false,nextFrame=0;
  let steps=[],queued=0,forward=0,right=0,active=false;
  let raf,confirmed,zooming=false,turnStart,lastTurn;
  const life=new AbortController();
  const listen=(name,cb)=>window.addEventListener(name,cb,{signal:life.signal});
  function dispose(){
    buffer.clear();
    life.abort();
    cancelAnimationFrame(raf);
    fetch('/nadir-frame',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id,release:true}),keepalive:true}).catch(()=>{});
  }
  listen('pagehide',e=>{if(!e.persisted)dispose();});
  function target(){
    up.set(0,1,0).applyQuaternion(orbit.pose);
    return home.location(up.x,up.y,up.z);
  }
  // Include all actual navigation events, but never classify a time-only
  // redraw as an input. An active command always beats an idle refresh.
  for(const name of ['pointerdown','wheel','input'])root.addEventListener(name,()=>{interaction=true;},{capture:true,passive:true});
  function project(){
    buffer.clear();
    turnStart=undefined;
    const a=canvas.clientWidth/Math.max(1,canvas.clientHeight);
    camera.aspect=a;
    camera.fov=a>=.85?fov:360/Math.PI*Math.atan(Math.tan(fov*Math.PI/360)*.85/a);
    camera.position.set(0,route(progress).y,0);
    camera.updateProjectionMatrix();
    orbit.project(camera);
    dirty=true;
  }
  function seek(t,direction=0,continuous=false){
    zooming=continuous;
    flight=direction;
    const was=progress;
    progress=clamp(t,0,1);
    if(was<=.11&&progress>.11)orbit.stop();
    if(progress!==1){
      steps=[];queued=0;coasting=false;active=false;
      if(progress<=.11){
        flightYaw=flightPitch=0;
        if(was>.11){
          // A new target uses its own spawn, never an old shore offset.
          scene=undefined;
          swim=false;
          generation++;
          confirmed=undefined;
          yaw=pitch=0;
        }
      }
    }
    const ground=progress===1;
    stick.hidden=person.hidden=dive.hidden=rise.hidden=!ground;
    $('.ff-target').toggleAttribute('hidden',progress>.11);
    $('.ff-help').textContent=ground?'Glisse pour regarder · ZQSD / WASD ou joystick · Maj pour courir · E pour sprinter · V pour la vue':
      progress<=.11?'Glisse pour tourner · Vise une destination puis choisis Sol · Molette ou pincement pour zoomer':
      'Molette ou pincement pour changer d’altitude · M pour masquer les commandes';
    travel.textContent=flight?'Pause':ground?'Remonter':'Descendre';
    zoom.value=Math.round(progress*10000);
    project();
  }
  function reset(origin,hash,t){
    generation++;
    confirmed=undefined;
    orbit.focus(origin);
    ready=coasting=refine=false;
    steps=[];queued=0;
    flightYaw=flightPitch=0;
    const preset=sceneStart(hash);
    scene=preset&&hash.length<=100?hash:undefined;
    swim=preset?.wetsuit??false;
    third=preset?.third??false;
    yaw=preset?.yaw??0;
    pitch=preset?.pitch??0;
    seek(preset?.progress??t);
  }
  function routeTo(origin){
    const hash=location.hash;
    const t=hash.startsWith('#vol=')?Number(hash.split(',')[2]||0):
      hash==='#meteo' ? .44 : hash==='#approche' ? .45 : 0;
    reset(origin,hash,Number.isFinite(t)?t:0);
  }
  function jump(t,continuous=false){orbit.stop();seek(t,0,continuous);}
  $('#ff-home').onclick=()=>reset(home,'#monde',0);
  $('#ff-orbit').onclick=()=>jump(0);
  $('#ff-ground').onclick=()=>jump(1);
  $('#ff-clouds').onclick=()=>jump(.46);
  travel.onclick=()=>seek(progress,flight?0:progress===1?-1:1);
  zoom.oninput=()=>jump(+zoom.value/10000,true);
  $('#ff-weather').onchange=e=>{
    weather.setRate(+e.target.value,performance.now());
    if(software&&Boolean(+e.target.value)!==animation)motion.click();
    dirty=true;
  };
  listen('resize',project);
  listen('hashchange',()=>routeTo(destination()));
  canvas.onwheel=e=>{
    e.preventDefault();
    jump(progress+clamp(e.deltaY*(e.deltaMode?16:1)*.0004,-.085,.085),true);
  };
  const span=()=>{
    const [a,b]=pointers.values();
    return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
  };
  function drag(name,e){
    orbit[name](2*e.clientX/canvas.clientWidth-1,2*e.clientY/canvas.clientHeight-1,e.timeStamp);
  }
  canvas.onpointerdown=e=>{
    canvas.focus();canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(progress<=.11&&pointers.size===1)drag('press',e);else orbit.stop();
  };
  canvas.onpointermove=e=>{
    const p=pointers.get(e.pointerId);
    if(!p)return;
    interaction=true;
    const old=pointers.size===2?span():0,dx=e.clientX-p.x,dy=e.clientY-p.y;
    p.x=e.clientX;p.y=e.clientY;
    if(old)jump(progress+Math.log(span()/old)*.16,true);
    else if(progress<=.11)drag('move',e);
    else if(progress===1){
      lastTurn=performance.now();
      turnStart??=lastTurn;
      yaw-=dx*.004;
      pitch=clamp(pitch-dy*.004,-1.34,1.34);
    }else{
      flightYaw-=dx*.004;
      flightPitch=clamp(flightPitch-dy*.004,-1.34,1.34);
    }
    dirty=true;
  };
  canvas.onpointerup=canvas.onpointercancel=e=>{
    pointers.delete(e.pointerId);
    if(!pointers.size)orbit.release(e.timeStamp);
  };
  function steer(e){
    const rect=stick.getBoundingClientRect();
    const x=(e.clientX-rect.left)/rect.width-.5,y=(e.clientY-rect.top)/rect.height-.5;
    const scale=Math.max(.31,Math.hypot(x,y));
    forward=-y/scale;right=x/scale;
    stick.firstElementChild.style.transform='translate('+right*80+'%,'+(-forward*80)+'%)';
  }
  stick.onpointerdown=e=>{stick.setPointerCapture(e.pointerId);steer(e);};
  stick.onpointermove=e=>{if(stick.hasPointerCapture(e.pointerId))steer(e);};
  function stop(){keys.clear();forward=right=0;stick.firstElementChild.style.transform='';}
  stick.onlostpointercapture=stop;
  listen('blur',stop);
  for(const [b,key] of [[dive,'c'],[rise,' ']]){
    b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);keys.add(key);};
    b.onlostpointercapture=()=>keys.delete(key);
  }
  listen('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.target.matches('input,select,textarea'))return;
    const k=e.key.toLowerCase();
    if(k==='v'&&!e.repeat){interaction=true;person.click();}
    if(k===' '&&e.target.matches('button'))return;
    if(k===' '||k.startsWith('arrow'))e.preventDefault();
    keys.add(k);
  });
  listen('keyup',e=>keys.delete(e.key.toLowerCase()));
  function enqueue(dt){
    if(dt<.00001||queued>=2.99)return;
    dt=Math.min(3-queued,dt);
    const held=k=>Number(keys.has(k));
    const f=clamp(forward+Math.max(held('w'),held('z'),held('arrowup'))-Math.max(held('s'),held('arrowdown')));
    const r=clamp(right+Math.max(held('d'),held('arrowright'))-Math.max(held('q'),held('a'),held('arrowleft')));
    const run=keys.has('shift'),sprint=keys.has('e'),d=held('c')-held(' ');
    const last=steps.at(-1);
    const heading=flightYaw+yaw;
    // Idle physics must not take all the queue space while a slow view
    // renders. Reserve time for the next key press, even on a long wait.
    if(!f&&!r&&!d&&!active&&!coasting&&last&&!last[0]&&!last[1]&&!last[5]&&last[3]>=.25)return;
    if(last&&last[0]===f&&last[1]===r&&last[2]===run&&Math.abs(last[4]-heading)<.01&&last[5]===d&&!!last[6]===sprint)last[3]+=dt;
    else if(steps.length<80)steps.push(sprint?[f,r,run,dt,heading,d,true]:[f,r,run,dt,heading,d]);
    else return;
    queued+=dt;
    if(f||r||d||active){dirty=true;interaction=true;}
    active=!!(f||r||d);
  }

  async function send(now,quality){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const size=relaySize(w,h,devicePixelRatio,quality);
    const t=clamp((progress-.7)/.3,0,1),weight=t*t*(3-2*t);
    const state={id,generation,scene,...capacity,...target(),progress,orbit:orbit.pose.toArray(),
      yaw:flightYaw+weight*yaw,pitch:clamp(flightPitch+weight*pitch,-1.57,1.57),third,swim,steps,
      time:Math.max(0,now-start)/1000,weatherTime:weather.at(now),...size};
    // Extra pixels are for stationary first-person turns only. Keep the
    // normal frame budget for all travel, simulation and handheld previews.
    const stillLook=!ready||turnStart!==undefined&&(!pointers.size||now-lastTurn>=80);
    state.look=stillLook&&!progressive&&quality==='full'&&progress===1&&!flight&&!third&&!swim&&
      !animation&&!active&&!coasting&&!confirmed?.wet;
    turnStart=undefined;
    // A refinement samples the same physical instant as its preview.
    // Replaying the idle steps would move water, clouds and limbs.
    if(refine&&confirmed&&quality==='full'&&!dirty&&!flight&&!coasting){
      state.time=confirmed.time;
      state.weatherTime=confirmed.weatherTime;
      state.steps=[];
    }
    if(progress>.11&&confirmed?.progress>.11&&confirmed.generation===generation&&
      confirmed.lat===state.lat&&confirmed.lon===state.lon&&Number.isFinite(confirmed.heading)){
      state.resume=[confirmed.x,confirmed.z,confirmed.heading];
    }
    pending=true;dirty=interaction=false;steps=[];queued=0;
    const message=setTimeout(()=>{
      if(!ready||dirty||flight||state.progress!==+canvas.dataset.progress){
        busy.textContent=ready?'Calcul de la vue…':'Préparation de la scène WebGL 2…';
        busy.hidden=false;
      }
    },ready?1500:350);
    const slow=setTimeout(()=>{
      if(ready||life.signal.aborted)return;
      busy.replaceChildren('Préparation de la scène en pleine résolution…');
      busy.classList.add('relay-error');
      busy.hidden=false;
    },9000);
    try{
      const {meta,blob}=await fetchFrame(state,life.signal,attempt=>{
        clearTimeout(message);
        busy.textContent='Relais occupé · nouvelle tentative '+attempt+'/4…';
        busy.hidden=false;
      });
      // While scrolling, a completed frame can still be on the way to
      // the new altitude. Keep the requested position and its dirty flag.
      const visible=()=>!life.signal.aborted&&state.generation===generation&&
        presentFrame(confirmed?.progress,state.progress,progress,zooming);
      if(!visible())return;
      const bitmap=await createImageBitmap(blob);
      try{
        if(!visible())return;
        if(quality==='preview'&&!progressive){dirty=true;return;}
        if(canvas.width!==state.w||canvas.height!==state.h){
          canvas.width=state.w;canvas.height=state.h;
        }
        ctx.drawImage(bitmap,(state.w-bitmap.width)/2,(state.h-bitmap.height)/2);
        buffer.accept(bitmap,state,meta);
        // Rebase a newer turn before paint, without flashing the older
        // camera direction between the network callback and the next RAF.
        if(canTurn())buffer.turn(flightYaw+yaw,clamp(flightPitch+pitch,-1.57,1.57));
      }finally{bitmap.close();}
      confirmed={generation:state.generation,lat:state.lat,lon:state.lon,orbit:state.orbit,
        progress:state.progress,yaw:state.yaw,pitch:state.pitch,time:state.time,weatherTime:state.weatherTime,
        x:meta.x,z:meta.z,heading:meta.heading,wet:meta.wet};
      canvas.dataset.terrain=meta.terrain;
      $('.ff-mode summary').textContent='WebGL 2 distant · '+canvas.width+' × '+canvas.height+
        (meta.terrain==='rust-wasm'?' · Rust/WASM':'');
      canvas.dataset.quality=quality;
      ready=true;
      software=meta.software;
      coasting=!!(meta.coasting||meta.recovering)&&state.progress===1;
      refine=quality==='preview';
      displayMode();
      canvas.dataset.progress=state.progress;
      const driver=meta.driver??(meta.software?'Logiciel':'WebGL 2');
      canvas.dataset.renderer=meta.software?'WebGL 2 · '+driver:'WebGL 2 distant';
      const elapsed=(performance.now()-now)/1000;
      const altitude=meta.clearance;
      $('#ff-height').textContent=state.progress===1?(meta.under?'Sous l’eau':meta.swimming?'Nage':meta.wet?'À gué':'Au sol'):
        altitude>1000?Math.round(altitude/1000).toLocaleString('fr-FR')+' km':Math.round(altitude)+' m';
      $('#ff-coords').textContent=state.lat.toFixed(2)+'° · '+state.lon.toFixed(2)+'°';
      $('#ff-fps').textContent=(refine?'Aperçu':driver)+' · '+elapsed.toFixed(1)+' s';
      if(flight&&state.progress===progress){
        const delta=clamp(elapsed/duration,.002,.055);
        const t=clamp(progress+delta*flight,0,1);
        seek(t,t===1||t===0?0:flight);
      }
    }catch(error){
      if(life.signal.aborted)return;
      buffer.clear();
      failed=true;
      console.warn('WebGL relay',error);
      const title=document.createElement('strong');
      title.textContent=error.name==='TimeoutError'?'Le rendu a pris trop de temps.':
        error.name==='Error'?error.message:'Connexion au serveur de rendu interrompue.';
      busy.replaceChildren(title,'Tu peux explorer en vue subjective simplifiée avec le '+localLabel+'.');
      busy.classList.add('relay-error');
      busy.hidden=false;
      const again=document.createElement('button');
      again.textContent='Réessayer';
      again.onclick=()=>{
        failed=false;dirty=true;busy.hidden=true;busy.classList.remove('relay-error');busy.replaceChildren();
      };
      const buttons=document.createElement('div');
      buttons.append(again,localButton());
      busy.append(buttons);
    }finally{
      clearTimeout(message);
      clearTimeout(slow);
      pending=false;
      if(!failed){busy.hidden=true;busy.classList.remove('relay-error');}
      nextFrame=performance.now()+(refine?120:0);
    }
  }
  function canTurn(){
    return progress===1&&!third&&!active&&!flight&&!coasting&&!animation;
  }
  function tick(now){
    if(life.signal.aborted)return;
    const dt=clamp((now-previous)/1000,0,.1);
    previous=now;
    if(!document.hidden&&!failed){
      if(orbit.active){orbit.tick(now);dirty=interaction=true;}
      if(progress===1&&ready)enqueue(dt);
      const looking=canTurn()&&ready;
      const covered=looking&&buffer.turn(flightYaw+yaw,clamp(flightPitch+pitch,-1.57,1.57));
      // Coalesce a short turn into one render of the final direction.
      // Beyond the guard, issue a real draw without waiting for release.
      const collecting=looking&&pointers.size===1&&turnStart!==undefined&&
        (now-turnStart<48||covered&&now-lastTurn<80&&now-turnStart<800);
      if(!pending&&!collecting){
        const mode=relayFrame({dirty,flight,coasting,animation,weather:weather.running,
          ground:progress===1,software,now,deadline:nextFrame,refine,progressive,interaction});
        if(mode)send(now,mode);
      }
    }
    raf=requestAnimationFrame(tick);
  }
  routeTo(site);
  raf=requestAnimationFrame(tick);
}
