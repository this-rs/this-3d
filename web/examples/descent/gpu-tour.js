import {createCrossing,crossingDuration} from './crossing.js';
import {createGpuCadence} from './gpu-cadence.js';
import {horizonEpoch,horizonMotion} from './horizon-motion.js';
import {rendererInfo} from './render-support.js';
import {stepTour,stepLens,entryTimes} from './step-tour.js';
import {districtSite} from './district-site.js';
import {createWalker,advanceWalker} from './walk.js';
import {sceneStart} from './scene-start.js';

const orbitSeconds=5;
const standard={phases:['Globe','Descente','Marche','Nage'],duration:orbitSeconds+crossingDuration};
// A close-up run stays at one landing site. Site loading and travel would
// otherwise dominate short samples and contaminate comparisons between views.
const tours=new Map([['#mesure',standard]]);
for(const [id,title] of [
  ['feuilles','Feuilles'],['nervures','Nervures'],['aiguilles','Aiguilles'],['epicea','Épicéa'],['plage','Plage'],
  ['contrejour','Pins à contre-jour'],
]){
  tours.set('#mesure-'+id,{scene:'#'+id,phases:[title],duration:10});
}
tours.set('#mesure-ilot',{scene:'#ilot',phases:['Îlot'],duration:10,hour:12,epoch:horizonEpoch,day:80});
tours.set('#mesure-bois',{scene:'#epicea',phases:['Zoom · Épicéa'],duration:10,zoom:-.222});
tours.set('#mesure-bourg',{scene:'#bourg',phases:['Zoom · Bourg et rivière'],duration:10,zoom:.06});
// Measure the same physical receiver at the near and far ends of the
// inspection flight. Zero is a fixed weather epoch, not live local time.
for(const [id,title,scene,hour,day] of [
  ['paroi','Paroi','#sol=-49.19686,-29.55858',13,355],
  ['poudre','Neige vierge','#neige',12.8,355],
  ['pont','Tablier du pont','#pont',8.2,80],
  ['sable','Sable','#sable',12,80],
]){
  tours.set('#mesure-'+id,{scene,phases:['Zoom · '+title],duration:10,hour,day,epoch:0,zoom:-.18,tilt:0});
}
// Hold the cloud source fixed for a reproducible flux. Particles, lake
// impacts and the walker still advance on the real surface clock.
tours.set('#mesure-pluie',{scene:'#sentier',phases:['Pluie'],duration:10,hour:12,epoch:96360,day:80});
tours.set('#mesure-grele',{scene:'#sentier',phases:['Grêle'],duration:10,hour:12,epoch:96480,day:80});
tours.set('#mesure-neige',{scene:'#sol=-49,-20.5',phases:['Neige'],duration:10,hour:12.8,epoch:1500,day:355});
tours.set('#mesure-tassement',{scene:'#sol=-49,-20.5',phases:['Grêle sur neige'],duration:10,hour:12.8,epoch:463950,day:355});
const grounds=['terre','sable','herbe','roche'],passSeconds=3;
const stepPhases=['Terre','Sable','Herbe','Gravillons'].flatMap(name=>[name+' · zoom',name+' · traces']);
tours.set('#mesure-rive',{shore:true,detailed:true,phases:['Course et entrée','Fond et appuis'],duration:entryTimes.run,hour:12,epoch:0,day:80});
tours.set('#mesure-pas',{steps:true,detailed:true,phases:stepPhases,duration:grounds.length*passSeconds,hour:12,epoch:0,day:80});
tours.set('#mesure-lisiere',{edge:true,detailed:true,phases:['Descente','Remontée'],duration:10,hour:12,epoch:0,day:80});
if(districtSite)tours.set('#mesure-ville',{town:true,detailed:true,duration:35,
  phases:['Montée du lac','Entrée en ville','Avenue et zoom'],hour:13,epoch:0,day:100});
export function tourRoute(hash){return tours.get(hash);}
const number=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1});

// One pass through the normal scene with its native buffers and real
// walker, waves, weather and dive. Only the input and camera are scripted.
export function gpuTour(view,route=standard){
  if(route.town){
    const pose=sceneStart('#course-ville');
    const walk=createWalker(view.walkHeight,view.obstacles,{swim:true,inertia:true,contact:view.contact});
    const look={...pose,thirdPerson:true,footContact:true,elapsed:0,distance:0,weatherTime:0};
    let frame=0;
    return t=>{
      // Preserve the swept contacts on slow frames. Turning and zooming
      // the camera never change the direction of the runner.
      const time=Math.min(route.duration,t);
      const goal=Math.round(time*60);
      while(frame<goal){
        look.yaw=pose.yaw;
        const running=look.z<pose.runTo;
        advanceWalker(walk,look,{forward:running?1:0,run:running},1/60);
        frame++;
      }
      look.time=look.fallTime=time;
      look.yaw=pose.yaw+.32*Math.sin(time*.58);
      look.detail=.68*(1-Math.cos(time*2*Math.PI/7));
      if(view.waiting(1,1,look))return;
      view.draw(1,look);
      return look.z<12?0:look.z<50?1:2;
    };
  }
  if(route.shore){
    const advance=stepTour(view,'course-eau');
    return t=>{
      const {look}=advance(t);
      if(view.waiting(1,1,look))return;
      view.draw(1,{...look,weatherTime:0});
      return look.groundCamera.elevation<0?1:0;
    };
  }
  if(route.steps){
    const fov=view.camera.fov;
    let current,advance;
    return t=>{
      const index=Math.min(grounds.length-1,Math.floor(t/passSeconds));
      if(index!==current){
        current=index;
        advance=stepTour(view,grounds[index],index*passSeconds);
      }
      const local=t-index*passSeconds;
      const {look}=advance(local);
      const zoom=local/advance.walkDuration;
      view.camera.fov=stepLens(look,zoom,fov);
      if(view.waiting(1,1,look))return;
      view.draw(1,{...look,weatherTime:0});
      return 2*index+(zoom>=1?1:0);
    };
  }
  if(route.edge)return t=>{
    // Cross 121 m in both directions. Advertise the destination early,
    // just like the wheel, but only draw a ready position on the flight.
    const time=Math.min(t,route.duration),down=time<route.duration/2;
    const progress=.76-.08*Math.cos(2*Math.PI*time/route.duration);
    const look={x:0,z:0,yaw:0,pitch:0,observer:'human',time,weatherTime:route.epoch};
    if(view.waiting(progress,down?.84:.68,look))return;
    view.draw(progress,look);
    return down?0:1;
  };
  if(route.scene==='#ilot')return t=>{
    const {progress,look}=horizonMotion(t);
    if(view.waiting(progress,progress,look))return;
    view.draw(progress,look);
    return 0;
  };
  if(route.scene){
    const {x,z,yaw,pitch,third,heading,detail,wetsuit,progress}=sceneStart(route.scene,view);
    return t=>{
      // Two identical five-second sweeps centred on the player's saved
      // pose. Keep animation live, weather frozen and the walker still.
      const time=Math.min(t,route.duration),angle=2*Math.PI*(time%5)/5,sweep=Math.sin(angle);
      const look={x,z,yaw:yaw+.14*sweep,pitch:pitch+.04*Math.sin(2*angle),
        observer:'human',time,weatherTime:route.epoch??0,fallTime:time};
      if(route.zoom){
        const delta=route.zoom*(1-Math.cos(angle))*.5;
        const p=progress+delta;
        look.yaw=yaw;
        look.pitch=pitch+(route.tilt??(route.scene==='#epicea'?3.2:-2))*delta;
        if(third)Object.assign(look,{thirdPerson:true,heading,wetsuit,elapsed:time,detail});
        if(view.waiting(p,p,look))return;
        view.draw(p,look);
        return 0;
      }
      // Prepare both the hiker and the reflection before the first
      // measured draw. Zoom the camera without turning the hiker.
      if(third)Object.assign(look,{thirdPerson:true,heading,wetsuit,elapsed:time,
        detail:detail===false?false:detail-.35*sweep});
      if(view.waiting(1,1,look))return;
      view.draw(1,look);
      return 0;
    };
  }
  const crossing=createCrossing(view);
  return t=>{
    if(t<orbitSeconds){
      if(view.waiting(0))return;
      const angle=Math.PI*(t/orbitSeconds-1);
      view.draw(0,{orbit:[0,0,Math.sin(angle),Math.cos(angle)],weatherTime:t,time:t});
      return 0;
    }
    const {progress,look}=crossing(t-orbitSeconds);
    if(view.waiting(progress,progress,look))return;
    const {swimming}=view.draw(progress,{...look,weatherTime:t,footContact:progress===1});
    return progress<1?1:swimming?3:2;
  };
}

// A phase's last fence can signal during the next one. Keep polling it,
// attribute each completion to its own phase and never wait synchronously.
export function tourMeter(gl,{phases,detailed}=standard){
  const stages=phases.map(()=>({counter:createGpuCadence(gl,{windowMS:Infinity}),sent:0,done:0,slow:0}));
  function poll(now){
    for(const s of stages)if(s.sent>s.done){
      const completed=s.counter.poll(now);
      if(completed){
        // The entire first batch is the cadence counter's time origin.
        // Both outstanding fences may already be ready on the first poll.
        if(!s.done)s.firstBatch=completed;
        const gap=now-(s.last??s.first);
        s.peak=Math.max(s.peak,gap);
        if(gap>25)s.slow++;
        s.last=now;
        s.done+=completed;
      }
    }
    return stages.every(s=>s.sent===s.done);
  }
  function submit(now,index,start=now){
    const s=stages[index];
    if(!s.sent){s.first=start;s.peak=0;}
    s.counter.submit(now,index);
    s.sent++;
  }
  function report(){
    return stages.map(({counter,sent,done,first,firstBatch,last,peak,slow})=>{
      const stats=counter.snapshot(undefined,detailed?first:undefined);
      if(done!==sent||stats.frames<1||stats.frames!==sent-firstBatch)return null;
      // Include first-use stalls and the tail of the queue, even when
      // several confirmations arrive together on the next animation tick.
      return {frames:sent,elapsedMS:last-first,fps:1000*sent/(last-first),p95MS:stats.p95MS,peakMS:peak,...(detailed?{slow}:{})};
    });
  }
  function busy(){
    return stages.reduce((total,s)=>total+s.counter.pending,0)>=2;
  }
  return {poll,submit,report,busy,dispose(){for(const s of stages)s.counter.dispose();}};
}

export async function measureTour(view,gl,canvas,device,route=standard){
  const {phases,duration,scene,detailed}=route;
  for(const node of canvas.parentElement.children)if(node!==canvas)node.hidden=true;
  const panel=document.createElement('section');
  panel.id='gpu-tour';
  panel.innerHTML=`
    <h1>Nadir · WebGL 2</h1>
    <div></div><small></small>
    <p role="status">Mesure en cours…</p>
    <table hidden><thead><tr><th>Scène</th><th>i/s</th><th>P95</th><th>Max</th>${detailed?'<th>&gt;25</th>':''}</tr></thead><tbody></tbody></table>
    <footer><button>Explorer</button><button>Relancer</button></footer>`;
  canvas.parentElement.append(panel);
  const {width,height,clientWidth,clientHeight}=canvas;
  panel.querySelector('div').textContent=width+' × '+height+' · HDR · MSAA '+gl.getParameter(gl.SAMPLES)+'×'+
    (scene?' · '+scene+' · Humain · Météo figée · 2 × 5 s':'');
  panel.querySelector('small').textContent=device;
  const status=panel.querySelector('p');
  if(route.edge)panel.querySelector('div').textContent+=' · Lisière · 2 × 5 s';
  if(scene)status.textContent='Préparation de la scène…';
  const [explore,retry]=panel.querySelectorAll('button');
  const exit=()=>location.reload();
  explore.onclick=()=>{location.hash='monde';};
  retry.onclick=exit;
  addEventListener('hashchange',exit,{once:true});
  if(detailed){
    if(!rendererInfo(gl).identified){
      panel.dataset.state='unavailable';
      status.textContent='GPU matériel non identifié par WebGL. Mesure indisponible sur ce navigateur.';
      return;
    }
    status.textContent='Préparation du terrain…';
  }
  const meter=tourMeter(gl,route),draw=gpuTour(view,route);
  const frame=()=>new Promise(requestAnimationFrame);
  let interrupted=document.hidden,previous,preparing=false,t=0,end,lastLabel,firstTick,start,setupMS;
  const interrupt=()=>{interrupted=true;};
  document.addEventListener('visibilitychange',interrupt);
  canvas.addEventListener('webglcontextlost',interrupt);
  try{
    while(true){
      const tick=await frame();
      // A late animation callback can carry an old timestamp. Advance
      // motion on that timeline but timestamp the actual fence polls.
      const now=detailed?performance.now():tick;
      firstTick??=now;
      if(interrupted||canvas.clientWidth!==clientWidth||canvas.clientHeight!==clientHeight||gl.isContextLost()){
        status.textContent='Mesure interrompue. Relance le test en gardant cet onglet visible et sa taille fixe.';
        return;
      }
      const complete=meter.poll(now);
      if(end!==undefined){
        if(complete||now-end>4000)break;
        continue;
      }
      if(meter.busy())continue;
      // Do not skip the descent during a seek that caught up with the
      // loader. Only simulation time pauses. The meter uses wall time.
      if(previous!==undefined&&!preparing)t+=Math.min(.2,(tick-previous)/1000);
      previous=tick;
      start??=now;
      const phase=draw(t);
      preparing=phase===undefined;
      if(preparing)continue;
      // Separate initial setup. Once moving, charge any preparation
      // between phases to the incoming phase, even before its first draw.
      setupMS??=now-firstTick;
      meter.submit(now,phase,detailed&&t>0?start:now);
      start=undefined;
      const label=phases[phase]+' · '+Math.floor(100*Math.min(1,t/duration))+' %';
      if(lastLabel!==label)status.textContent=lastLabel=label;
      if(t>=duration)end=now;
    }
    const results=meter.report();
    const table=panel.querySelector('table');
    results.forEach((value,i)=>{
      const row=table.tBodies[0].insertRow();
      row.insertCell().textContent=phases[i];
      row.insertCell().textContent=value?number.format(value.fps):'—';
      row.insertCell().textContent=value?number.format(value.p95MS):'—';
      row.insertCell().textContent=value?number.format(value.peakMS):'—';
      if(detailed)row.insertCell().textContent=value?value.slow:'—';
    });
    const total=scene&&results[0];
    const note=detailed?'Préparation du parcours '+number.format(setupMS/1000)+' s. '+
      (route.steps?'Zoom en marchant puis traces au sol. ':'Aller-retour à la lisière. ')+
      'La colonne >25 compte les écarts de plus de 25 ms. ':'';
    status.textContent=note+(total?total.frames+' images en '+number.format(total.elapsedMS/1000)+' s. ':'')+
      'Images terminées par le GPU. P95 et maximum des écarts en ms. Cible 60 i/s (16,7 ms).'+
      (results.includes(null)?' Données incomplètes pour les lignes sans valeur.':'');
    table.hidden=false;
  }finally{
    document.removeEventListener('visibilitychange',interrupt);
    canvas.removeEventListener('webglcontextlost',interrupt);
    meter.dispose();
  }
}
