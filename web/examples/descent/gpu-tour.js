import {createCrossing,crossingDuration} from './crossing.js';
import {createGpuCadence} from './gpu-cadence.js';

const orbitSeconds=5;
const phases=['Globe','Descente','Marche','Nage'];
const number=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1});

// One pass through the normal scene with its native buffers and real
// walker, waves, weather and dive. Only the input and camera are scripted.
export function gpuTour(view){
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
export function tourMeter(gl){
  const stages=phases.map(()=>({counter:createGpuCadence(gl,{windowMS:Infinity}),sent:0,done:0}));
  function poll(now){
    for(const s of stages)if(s.sent>s.done){
      const completed=s.counter.poll(now);
      if(completed){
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
    return stages.map(({counter,sent,done,first,last,peak})=>{
      const stats=counter.snapshot();
      if(done!==sent||stats.frames!==sent-1||stats.frames<1)return null;
      // Include first-use stalls and the tail of the queue, even when
      // several confirmations arrive together on the next animation tick.
      return {frames:sent,fps:1000*sent/(last-first),p95MS:stats.p95MS,peakMS:peak};
    });
  }
  function busy(){
    return stages.reduce((total,s)=>total+s.counter.pending,0)>=2;
  }
  return {poll,submit,report,busy,dispose(){for(const s of stages)s.counter.dispose();}};
}

export async function measureTour(view,gl,canvas,device){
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
  panel.querySelector('div').textContent=width+' × '+height+' · HDR · MSAA '+gl.getParameter(gl.SAMPLES)+'×';
  panel.querySelector('small').textContent=device;
  const status=panel.querySelector('p');
  const [explore,retry]=panel.querySelectorAll('button');
  const exit=()=>location.reload();
  explore.onclick=()=>{location.hash='monde';};
  retry.onclick=exit;
  addEventListener('hashchange',exit,{once:true});
  const meter=tourMeter(gl),draw=gpuTour(view);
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
      const label=phases[phase]+' · '+Math.floor(100*Math.min(1,t/(orbitSeconds+crossingDuration)))+' %';
      if(lastLabel!==label)status.textContent=lastLabel=label;
      if(t>=orbitSeconds+crossingDuration)end=now;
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
    status.textContent='Images terminées par le GPU. P95 et maximum des écarts en ms. Cible 16,7 ms.'+
      (results.includes(null)?' Données incomplètes pour les lignes sans valeur.':'');
    table.hidden=false;
  }finally{
    document.removeEventListener('visibilitychange',interrupt);
    canvas.removeEventListener('webglcontextlost',interrupt);
    meter.dispose();
  }
}
