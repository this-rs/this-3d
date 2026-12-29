import {createCrossing,crossingDuration} from './crossing.js';
import {createGpuCadence} from './gpu-cadence.js';
import {horizonEpoch,horizonMotion} from './horizon-motion.js';
import {stepTour} from './step-tour.js';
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
const grounds=['terre','sable','herbe','roche'];
tours.set('#mesure-pas',{steps:true,phases:['Terre','Sable','Herbe','Gravillons'],duration:12,hour:12,epoch:0,day:80});
export function tourRoute(hash){return tours.get(hash);}
const number=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1});

// One pass through the normal scene with its native buffers and real
// walker, waves, weather and dive. Only the input and camera are scripted.
export function gpuTour(view,route=standard){
  if(route.steps){
    let current,advance;
    return t=>{
      const index=Math.min(grounds.length-1,Math.floor(t/3));
      if(index!==current){
        current=index;
        advance=stepTour(view,grounds[index],index*3);
      }
      const {look}=advance(t-index*3);
      if(view.waiting(1,1,look))return;
      view.draw(1,{...look,weatherTime:0});
      return index;
    };
  }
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
export function tourMeter(gl,{phases}=standard){
  const stages=phases.map(()=>({counter:createGpuCadence(gl,{windowMS:Infinity}),sent:0,done:0}));
  function poll(now){
    for(const s of stages)if(s.sent>s.done){
      const completed=s.counter.poll(now);
      if(completed){
        // The entire first batch is the cadence counter's time origin.
        // Both outstanding fences may already be ready on the first poll.
        if(!s.done)s.firstBatch=completed;
        s.peak=Math.max(s.peak,now-(s.last??s.first));
        s.last=now;
        s.done+=completed;
      }
    }
    return stages.every(s=>s.sent===s.done);
  }
  function submit(now,index){
    const s=stages[index];
    if(!s.sent){s.first=now;s.peak=0;}
    s.counter.submit(now,index);
    s.sent++;
  }
  function report(){
    return stages.map(({counter,sent,done,first,firstBatch,last,peak})=>{
      const stats=counter.snapshot();
      if(done!==sent||stats.frames<1||stats.frames!==sent-firstBatch)return null;
      // Include first-use stalls and the tail of the queue, even when
      // several confirmations arrive together on the next animation tick.
      return {frames:sent,elapsedMS:last-first,fps:1000*sent/(last-first),p95MS:stats.p95MS,peakMS:peak};
    });
  }
  function busy(){
    return stages.reduce((total,s)=>total+s.counter.pending,0)>=2;
  }
  return {poll,submit,report,busy,dispose(){for(const s of stages)s.counter.dispose();}};
}

export async function measureTour(view,gl,canvas,device,route=standard){
  const {phases,duration,scene}=route;
  for(const node of canvas.parentElement.children)if(node!==canvas)node.hidden=true;
  const panel=document.createElement('section');
  panel.id='gpu-tour';
  panel.innerHTML=`
    <h1>Nadir · WebGL 2</h1>
    <div></div><small></small>
    <p role="status">Mesure en cours…</p>
    <table hidden><thead><tr><th>Scène</th><th>i/s</th><th>P95</th><th>Max</th></tr></thead><tbody></tbody></table>
    <footer><button>Explorer</button><button>Relancer</button></footer>`;
  canvas.parentElement.append(panel);
  const {width,height,clientWidth,clientHeight}=canvas;
  panel.querySelector('div').textContent=width+' × '+height+' · HDR · MSAA '+gl.getParameter(gl.SAMPLES)+'×'+
    (scene?' · '+scene+' · Humain · Météo figée · 2 × 5 s':'');
  panel.querySelector('small').textContent=device;
  const status=panel.querySelector('p');
  if(scene)status.textContent='Préparation de la scène…';
  const [explore,retry]=panel.querySelectorAll('button');
  const exit=()=>location.reload();
  explore.onclick=()=>{location.hash='monde';};
  retry.onclick=exit;
  addEventListener('hashchange',exit,{once:true});
  const meter=tourMeter(gl,route),draw=gpuTour(view,route);
  const frame=()=>new Promise(requestAnimationFrame);
  let interrupted=document.hidden,previous,preparing=false,t=0,end,lastLabel;
  const interrupt=()=>{interrupted=true;};
  document.addEventListener('visibilitychange',interrupt);
  canvas.addEventListener('webglcontextlost',interrupt);
  try{
    while(true){
      const now=await frame();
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
      if(previous!==undefined&&!preparing)t+=Math.min(.2,(now-previous)/1000);
      previous=now;
      const phase=draw(t);
      preparing=phase===undefined;
      if(preparing)continue;
      meter.submit(now,phase);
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
    });
    const total=scene&&results[0];
    status.textContent=(total?total.frames+' images en '+number.format(total.elapsedMS/1000)+' s. ':'')+
      'Images terminées par le GPU. P95 et maximum des écarts en ms. Cible 60 i/s (16,7 ms).'+
      (results.includes(null)?' Données incomplètes pour les lignes sans valeur.':'');
    table.hidden=false;
  }finally{
    document.removeEventListener('visibilitychange',interrupt);
    canvas.removeEventListener('webglcontextlost',interrupt);
    meter.dispose();
  }
}
