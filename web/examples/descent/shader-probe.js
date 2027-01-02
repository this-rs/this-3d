import {createCrossing} from './crossing.js';

// Keep the real vertex layout, draw mode, MSAA and backbuffer. A successful
// link alone is not evidence that ANGLE built a Metal render pipeline.
const shoreCases=[
  {kind:'LITTORAL',at:.5492,wind:true},
  {kind:'LAKE',at:.8568,wind:true},
  {kind:'LITTORAL',at:.93,wind:true,walker:true},
  {kind:'LITTORAL',at:1,swim:true},
  {kind:'LAKE',at:1,swim:true}
];
function fingerprint(source){
  let h=2166136261;
  for(let i=0;i<source.length;i++)h=Math.imul(h^source.charCodeAt(i),16777619);
  return (h>>>0).toString(16).padStart(8,'0');
}
const frame=()=>new Promise(requestAnimationFrame);
export function lastProbe(buildName){
  try{return sessionStorage.getItem('nadir-shaders:'+buildName)?.slice(0,2048);}catch{return null;}
}
async function confirmDraw(gl,check){
  check();
  const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(!sync)throw Error('Barrière GPU indisponible');
  gl.flush();
  const deadline=performance.now()+30000;
  try{
    for(;;){
      await frame();
      check();
      const state=gl.clientWaitSync(sync,0,0);
      if(state===gl.CONDITION_SATISFIED||state===gl.ALREADY_SIGNALED)break;
      if(state===gl.WAIT_FAILED)throw Error('Attente GPU refusée');
      if(performance.now()>deadline)throw Error('Aucune confirmation en 30 s');
    }
    check();
  }finally{if(!gl.isContextLost())gl.deleteSync(sync);}
}

// Isolate the first indexed draw of each variant. Nothing in the normal
// player modifies Three or wraps a GL call. Never replay after a loss.
export function showShaderProbe(view,renderer,buildName,cases=shoreCases){
  const {context:gl,canvas}=view;
  const main=canvas.parentElement;
  for(const node of main.children)if(node!==canvas)node.hidden=true;
  canvas.style.visibility='hidden';
  const panel=document.createElement('section');
  panel.id='gpu-tour';
  panel.innerHTML=`<h1>Nadir · Shaders de l’eau</h1>
    <small></small>
    <p>Un dessin par programme, avec confirmation du GPU. Un échec peut interrompre WebGL dans les autres onglets. Ferme les autres vues 3D avant le test.</p>
    <pre id="probe-report" aria-live="polite" style="white-space:pre-wrap;overflow-wrap:anywhere;user-select:text"></pre>
    <footer style="flex-wrap:wrap"><button id="probe-start">Tester les shaders</button>
    <button id="probe-copy">Copier le résultat</button></footer>`;
  main.append(panel);
  const label=buildName+' · '+canvas.width+' × '+canvas.height;
  panel.querySelector('small').textContent=label;
  const report=panel.querySelector('pre'),start=panel.querySelector('#probe-start'),copy=panel.querySelector('#probe-copy');
  if(cases===shoreCases){
    const explore=document.createElement('button');
    explore.textContent='Explorer la planète';
    explore.onclick=()=>{location.hash='monde';};
    panel.querySelector('footer').append(explore);
  }
  const key='nadir-shaders:'+buildName;
  const previous=lastProbe(buildName);
  report.textContent=previous?'Dernier essai dans cet onglet\n'+previous:'Prêt · '+cases.length+' programmes';
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(report.textContent);copy.textContent='Copié';}
    catch{getSelection().selectAllChildren(report);copy.textContent='Sélectionné';}
  };
  function record(message){
    report.textContent=message;
    try{sessionStorage.setItem(key,message);}catch{}
  }
  let lost=false;
  canvas.addEventListener('webglcontextlost',()=>{lost=true;},{once:true});
  function check(){
    if(lost||gl.isContextLost())throw Error('Contexte WebGL perdu');
    const error=gl.getError();
    if(error)throw Error('Erreur WebGL '+error);
  }
  start.onclick=async()=>{
    start.disabled=true;
    panel.dataset.state='running';
    let confirmed=label+'\nEmpreintes des sources · sommet / fragment\n';
    try{
      const crossing=createCrossing(view);
      for(const {kind,at,wind=false,walker=false,swim=false} of cases){
        const name=[kind,wind&&'WIND_ONLY',walker&&'WALKER'].filter(Boolean).join('+');
        record(confirmed+'En attente · '+name);
        await frame();
        check();
        const look=swim?crossing(12.5).look:{...view.spawn,time:at*22,weatherTime:at*22,thirdPerson:true};
        const render=renderer.renderBufferDirect,source=gl.shaderSource,draw=gl.drawElements;
        const hashes=[];
        let selected=false,draws=0;
        try{
          gl.shaderSource=function(shader,code){
            hashes.push(fingerprint(code));
            record(confirmed+'Compilation · '+name+' · '+hashes.join(' / '));
            return source.call(this,shader,code);
          };
          gl.drawElements=function(...args){
            draws++;
            record(confirmed+'Dessin · '+name+' · '+hashes.join(' / '));
            return draw.apply(this,args);
          };
          renderer.renderBufferDirect=function(camera,scene,geometry,material){
            const d=material.defines;
            if(selected||this.getRenderTarget()||!geometry.attributes.slopeLevel||!material.colorWrite||
              !d?.[kind]||d.TREAD||d.AIRBORNE||!!d.WIND_ONLY!==wind||!!d.WALKER!==walker)return;
            selected=true;
            return render.apply(this,arguments);
          };
          view.draw(at,look);
        }finally{
          renderer.renderBufferDirect=render;
          gl.shaderSource=source;
          gl.drawElements=draw;
        }
        check();
        if(draws!==1||hashes.length!==2)throw Error('Dessin isolé introuvable');
        await confirmDraw(gl,check);
        confirmed+='✓ '+name+' · '+hashes.join(' / ')+'\n';
        record(confirmed);
      }
      record(confirmed+'Tous les dessins ont été confirmés.');
      panel.dataset.state='passed';
    }catch(error){
      record(report.textContent+'\nArrêt · '+error.message);
      panel.dataset.state='stopped';
    }
  };
}
