import {mountSceneV2} from '../../src/scene-v2.js';
import {createWorld} from '../../src/world.js';
import {engineMotion} from '../../src/motion.js';

const status=document.querySelector('#receipt');
const canvas=document.querySelector('canvas'), keys=new Set();
const response=await fetch('./world.json');
if(!response.ok)throw new Error('Cannot open world.json');
const documentData=await response.json();
let world, view, run=true, recorded=[], replay=null, frameId, last, remainder=0;
let closed=false,cursor=0,blocked=false;
const keysToMove=()=>{
  const has=(a,b)=>keys.has(a)||keys.has(b);
  const x=Number(has('ArrowRight','d'))-Number(has('ArrowLeft','a'));
  const z=Number(has('ArrowDown','s'))-Number(has('ArrowUp','w'));
  const n=Math.max(1,Math.hypot(x,z));return [x/n,z/n];
};
const controls=new AbortController(), {signal}=controls;
try{
  world=await createWorld(documentData,{journalLimit:0});
  view=mountSceneV2(canvas,documentData.scene,{overlay:document.querySelector('#labels'),autoFrame:true,orbit:true});
  const resize=()=>{view.resize(canvas.clientWidth,canvas.clientHeight,Math.min(devicePixelRatio,2));view.render()};
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  const first=world.checkpoint();
  const mode=document.querySelector('#mode'), button=document.querySelector('#replay');
  document.querySelector('#fit').onclick=()=>{view.fit();view.render()};
  mode.onclick=()=>{run=!run;mode.textContent=run?'Pause':'Resume';last=undefined;};
  button.onclick=async()=>{
    if(!recorded.length||replay)return;
    const captured=recorded.slice();run=false;button.disabled=true;
    try{
      const restored=await createWorld(documentData,{snapshot:first,journalLimit:0});
      if(closed){restored.dispose();return;}
      world.dispose();world=restored;
      replay=captured;cursor=0;blocked=false;remainder=0;
      run=true;mode.textContent='Pause';last=undefined;
    }catch(error){status.textContent=String(error);button.disabled=false;}
  };
  const supported=new Set(['ArrowLeft','ArrowUp','ArrowDown','ArrowRight','w','a','s','d']);
  addEventListener('keydown',e=>{if(supported.has(e.key)){e.preventDefault();keys.add(e.key)}},{signal});
  addEventListener('keyup',e=>keys.delete(e.key),{signal});
  addEventListener('blur',()=>keys.clear(),{signal});
  for(const el of document.querySelectorAll('[data-key]')){
    const k=el.dataset.key;el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);keys.add(k)};
    el.onpointerup=el.onpointercancel=el.onlostpointercapture=()=>keys.delete(k);
  }
  const draw=()=>{
    for(const node of documentData.scene.nodes){
      const pose=world.pose(node.id),mesh=view.objects.get(node.id);
      if(!pose){if(world.removal(node.id))mesh.visible=false;continue;}
      mesh.visible=node.visible??true;
      mesh.position.fromArray(pose.position);
      mesh.quaternion.fromArray(pose.rotation);
    }
    const a=world.actor('pilot').observe(),b=world.actor('observer').observe();
    const seen=o=>o.visible.some(x=>x.id==='goal')?'target visible':'target hidden';
    status.textContent=['Tick '+world.tick+' · '+(replay?'replaying':'live')+(blocked?' · contact with obstacle':''),
      'Pilot: '+seen(a)+' | Observer: '+seen(b),'pilot x = '+a.self.position[0].toFixed(2)].join('\n');
    status.dataset.tick=world.tick;
    view.render();
  };
  function animate(now){
    if(run){
      const tick=engineMotion.fixedFrame(remainder,last===undefined?0:(now-last)/1000);
      remainder=tick.remainder;last=now;
      for(let i=0;i<tick.steps;i++){
        if(replay&&cursor>=replay.length){replay=null;run=false;mode.textContent='Resume';button.disabled=false;break}
        if(!replay&&recorded.length>=3600){run=false;mode.textContent='Resume';break}
        const move=replay?replay[cursor++]:keysToMove();
        const result=world.step([world.actor('pilot').intent(move,world.tick)]);
        if(!replay)recorded.push(move);
        blocked||=result.events.some(e=>e.id==='pilot'&&e.blocked);
      }
      draw();
    }
    frameId=requestAnimationFrame(animate);
  }
  resize();draw();frameId=requestAnimationFrame(animate);
  addEventListener('pagehide',()=>{
    closed=true;controls.abort();cancelAnimationFrame(frameId);observer.disconnect();view.dispose();world.dispose();
  },{once:true});
}catch(error){world?.dispose();view?.dispose();status.textContent='World unavailable: '+error.message;}
