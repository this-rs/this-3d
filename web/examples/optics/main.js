import {rasterView} from './raster.js';
import {buildSceneV2,validateSceneV2} from '../../src/scene-v2.js';
import {captureOpticsScene,mountOpticsDisplay} from '../../src/optics-three.js';
import {mountGpuOptics} from '../../src/optics-gpu.js';
import {createOpticsRenderer} from '../../src/optics.js';
import {comparePixels,experiment,inspectFrame,locateDifferences} from './compare.js';

const byId=id=>document.getElementById(id);
const [rust,guide,controls,ior,x,transmission,history,reset,status,quality,shape,comparison]=
  ['rust','guide','controls','ior','position','transmission','history','reset','status','quality','shape','comparison'].map(byId);
const cpu=byId('cpu-reference');
const context=rust.getContext('2d',{alpha:false,willReadFrequently:true});
const number=new Intl.NumberFormat('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2});
const count=n=>n.toLocaleString('fr-FR');
const diagnosticKeys=['small','moderate','large','onLens','outsideLens'];
function clearComparison(message){
  comparison.textContent=message;
  for(const key of Object.keys(comparison.dataset))delete comparison.dataset[key];
  for(const key of diagnosticKeys)byId(key).textContent='—';
  byId('detail').textContent='';
}
const mode=()=>document.querySelector('[name=mode]:checked').value;
const lifetime=new AbortController(), {signal}=lifetime;
const renderers=new Map(), graphs=new Map();
let original,reference,adapter,frame,queued,busy=false,sequence=0,clearHistory=true;
const captions={
  strict:'Deux calculs indépendants utilisent le même traceur Rust. La vue de gauche lit les objets Three.js, celle de droite lit le document JSON.',
  gpu:'À gauche, un shader WebGL 2 trace ses propres rayons. Les calculs en simple précision peuvent diverger sur les silhouettes et les reflets.',
  raster:'À gauche, le matériau physique de Three.js échantillonne une image de fond. Il estime le trajet dans le verre à partir de son épaisseur.',
  depth:'La profondeur de la première surface va du clair au sombre, de 3 à 9 m sur l’axe de la caméra.',
  motion:'Déplacez la forme. Le vecteur pointe vers le pixel précédent, à gauche en turquoise et à droite en orange.',
  delta:'Les différences entre les deux images finales apparaissent en orange, amplifiées 16 fois. Le compteur utilise les valeurs originales.',
};
const pairedCaptions={
  gpu:'Même shader de rayons, deux contextes WebGL 2. Three.js envoie la scène de gauche. Rust pilote directement le GPU à droite via Leptos.',
  raster:'Deux rendus Three.js distincts. À droite, Leptos monte le même matériau physique. La réfraction est estimée à partir de l’image de fond.',
};
const method={strict:'Scène 3D → Rust → WebGL 2',gpu:'Rayons · WebGL 2',raster:'Matériau physique · WebGL 2'};

async function local(path) {
  const response=await fetch(path,{signal});
  if(!response.ok)throw new Error('Fichier introuvable — '+path);
  return response;
}

// At most one outstanding job per worker. No shared image or temporal state.
function tracer(wasm){
  let worker,active,sent=false,localRenderer;
  // Browsers may forbid worker creation in sandboxed local documents.
  // Keep the same WASM algorithm and separate instances in that case.
  async function fallback(){
    const task=active;
    if(!task)return;
    try{
      localRenderer??=await createOpticsRenderer(wasm);
      const {scene,width,height,options,guides}=task;
      const rgba=localRenderer.render(scene,width,height,options);
      task.resolve(guides?{rgba,...localRenderer.guides()}:{rgba});
    } catch(error){task.reject(error);}
    finally{active=undefined;}
  }
  try {
    worker=new Worker(new URL('./trace-worker.js',import.meta.url),{type:'module'});
    worker.onmessage=({data})=>{
      if(data.error)active.reject(new Error(data.error));
      else active.resolve(data);
      active=undefined;
    };
    worker.onerror=event=>{
      event.preventDefault();
      worker.terminate();
      worker=undefined;
      status.dataset.execution='local';
      if(sent&&active&&!active.options.reset)active.options={...active.options,reset:true};
      clearHistory=true;
      fallback();
    };
  } catch { status.dataset.execution='local'; }
  signal.addEventListener('abort',()=>{worker?.terminate();localRenderer?.dispose();},{once:true});
  return (scene,width,height,options,guides=false)=>new Promise((resolve,reject)=>{
    if(active)return reject(new Error('Calcul en cours.'));
    active={resolve,reject,scene,width,height,options,guides};
    if(!worker){fallback();return;}
    worker.postMessage({wasm:sent?undefined:wasm,scene,width,height,options,guides});
    sent=true;
  });
}

let paired;
async function renderLeptos(job){
  if(!paired){
    const module=await import('./leptos.js').catch(()=>{
      throw new Error('Module Leptos absent. Relancez npm run optics depuis le dossier web.');
    });
    signal.throwIfAborted();
    paired=module.createLeptosComparison(signal);
  }
  return paired(job);
}

// Keep one context per backend. Their buffer, antialias and preservation
// settings differ and cannot be changed after the context is created.
function target(kind){
  let entry=renderers.get(kind);
  const old=byId('three');
  if(!entry){
    const canvas=old.cloneNode(false);
    canvas.addEventListener('webglcontextrestored',()=>{if(mode()===kind)request(true);},{signal});
    const display=kind==='strict'?mountOpticsDisplay(canvas):kind==='gpu'?mountGpuOptics(canvas):rasterView();
    entry={canvas,display};
    renderers.set(kind,entry);
  }
  if(old!==entry.canvas)old.replaceWith(entry.canvas);
  return entry;
}

function presentLeft(job,output){
  const {live}=job;
  const {kind,width,height,samples}=job;
  const entry=target(kind);
  if(kind==='raster')return entry.display.render(entry.canvas,live,width,height);
  if(kind==='strict')entry.display.present(output.rgba,width,height);
  else entry.display.render(live,width,height,{samples});
  return entry.display.readPixels();
}

function inspect(){
  if(!frame)return;
  const {width,height,kind,right,diff}=frame;
  if((!diff&&guide.value==='delta')||(!right.motion&&['difference','motion'].includes(guide.value)))guide.value='color';
  const {pixels,changed}=inspectFrame(guide.value,right,diff);
  context.putImageData(new ImageData(pixels,width,height),0,0);
  byId('caption').textContent=guide.value==='difference'
    ?count(changed)+' pixels modifiés par l’historique (écart ×96). Coupez la transmission, activez l’historique puis déplacez la forme.'
    :captions[guide.value]??(frame.pair?pairedCaptions[kind]:captions[kind]);
}

function prepare(job){
  job.scene=experiment(original,job);
  let graph=graphs.get(job.shape);
  if(!graph){
    const source=originalForShape(job.shape);
    graph={source,built:buildSceneV2(source)};
    graphs.set(job.shape,graph);
  }
  const lens=graph.built.objects.get('lens');
  lens.position.x=job.x;
  lens.material.ior=job.ior;
  lens.material.transmission=Number(job.transmission);
  job.live=captureOpticsScene(graph.built,graph.source);
  // GPU interaction runs at the browser's pace, independent of the CPU queue.
  // Publish a verdict only after both views finish the exact same request.
  if(job.kind!=='strict'&&!job.pair){
    try {
      job.left=presentLeft(job);
      byId('three').hidden=false;
      byId('method').textContent=method[job.kind];
      status.textContent='Référence en cours…';
    } catch(error){job.problem=error;}
  }
}

async function draw(job){
  const {kind,width,height,samples,reset,historyWeight,scene,live}=job;
  const opts={reset,samples,historyWeight};
  const [direct,converted]=await Promise.allSettled([
    job.pair?renderLeptos(job):reference?.(scene,width,height,opts,true),
    kind==='strict'?adapter?.(live,width,height,opts):null,
  ]);
  if(signal.aborted||queued)return;
  const right=direct.value;
  let left=job.left,why=direct.reason??converted.reason??job.problem;
  try {
    if(job.pair)left=presentLeft(job);
    else if(kind==='strict'&&converted.value)left=presentLeft(job,converted.value);
  } catch(error) {why=error;}
  byId('three').hidden=!left;
  rust.hidden=!right;
  guide.disabled=!right;
  if(!right&&!left)throw why??new Error('Aucun moteur disponible.');
  if(right){
    if(rust.width!==width||rust.height!==height){rust.width=width;rust.height=height;}
    context.putImageData(new ImageData(right.rgba,width,height),0,0);
  }
  byId('method').textContent=method[kind];
  byId('driver').textContent=job.pair?(kind==='gpu'?'Leptos · GPU Rust':'Leptos · Three.js'):'Rust · CPU';
  guide.querySelector('[value=delta]').disabled=!right||!left;
  if(!right||!left){
    frame=right?{width,height,kind,right,pair:job.pair}:undefined;
    inspect();
    clearHistory=true;
    fail(why??new Error('Module WASM indisponible.'));
    status.dataset.state='partial';
    byId('caption').textContent=right?'Rust seul · vue Three.js indisponible.':'Three.js seul · vue Rust indisponible.';
    return;
  }
  const diff=comparePixels(left,context.getImageData(0,0,width,height).data);
  const breakdown=locateDifferences(diff.delta,right.ids,scene);
  frame={width,height,kind,right,diff,pair:job.pair};
  Object.assign(comparison.dataset,{different:diff.changed>0,changed:diff.changed,total:width*height,
    max:diff.maximum,mae:diff.mae,...breakdown});
  for(const key of diagnosticKeys)byId(key).textContent=count(breakdown[key]);
  comparison.textContent=count(diff.changed)+' / '+count(width*height)+' pixels différents';
  byId('detail').textContent='Écart maximal '+diff.maximum+' / 255 · '+width+' × '+height;
  inspect();
  Object.assign(status.dataset,{state:'ready',frame:++sequence,mode:kind,reference:job.pair?'pair':'cpu',ior:job.ior,x:job.x,
    transmission:job.transmission?'on':'off',shape:job.shape,samples,history:historyWeight});
  status.textContent=(diff.changed===0?'Images identiques':'Écart mesuré')+
    (status.dataset.execution==='local'?' · calcul local':'');
}

function originalForShape(shape){
  return experiment(original,{shape,x:0,ior:1.52,transmission:true});
}

function fail(error){
  status.dataset.state='error';
  status.textContent=error.message;
  clearComparison('Comparaison indisponible');
  clearHistory=true;
}
async function pump(){
  if(!queued||signal.aborted)return;
  const job=queued;
  if(busy&&job.pair)return;
  try { if(!job.scene)prepare(job); }
  catch(error){queued=undefined;fail(error);return;}
  if(busy)return;
  busy=true;
  queued=undefined;
  try{await draw(job);}
  catch(error){
    if(queued)queued.reset=true;
    else fail(error);
  }
  finally{
    busy=false;
    if(queued)requestAnimationFrame(pump);
  }
}
function request(cut){
  const kind=mode(), width=Number(quality.value);
  cpu.disabled=kind==='strict'||!reference;
  byId('cpu-control').hidden=kind==='strict';
  const pair=kind!=='strict'&&!cpu.checked;
  for(const name of ['difference','motion']){
    guide.querySelector('[value='+name+']').disabled=pair;
    if(pair&&guide.value===name)guide.value='color';
  }
  ior.disabled=!transmission.checked;
  history.disabled=kind!=='strict';
  byId('index-value').value=number.format(ior.valueAsNumber);
  byId('position-value').value=number.format(x.valueAsNumber)+' m';
  byId('history-value').value=history.disabled?'Désactivé':Math.round(history.valueAsNumber*100)+' %';
  byId('blend').textContent=history.disabled?'Activez la parité stricte pour filtrer les deux images.':'Le filtre exclut le verre et le métal.';
  status.dataset.state='loading';
  status.textContent='Calcul en cours…';
  clearComparison('Comparaison en cours…');
  queued={kind,pair,shape:shape.value,width,height:width*2/3,samples:width===336?1:4,
    x:x.valueAsNumber,ior:ior.valueAsNumber,transmission:transmission.checked,
    historyWeight:history.disabled?0:history.valueAsNumber,reset:!!(cut||clearHistory||queued?.reset)};
  clearHistory=false;
  requestAnimationFrame(pump);
}
function restore(preset){
  const high=preset==='high',edge=preset==='edge';
  // Replay the off-axis sphere in any selected backend without changing it.
  if(!edge)cpu.checked=false;
  if(!edge)document.querySelector(reference?'[name=mode][value=strict]':'[name=mode][value=raster]').checked=true;
  transmission.checked=true;
  x.value=edge ? .8 : high ? .09 : 0;
  ior.value=high?2.11:1.52;
  history.value=high ? .65 : 0;
  guide.value='color';
  shape.value='sphere';
  quality.value='600';
  request(true);
}
async function start(){
  original=validateSceneV2(await (await local('./scene.json')).json());
  try {
    const wasm=new Uint8Array(await (await local('../../build/optics.wasm')).arrayBuffer());
    if(!WebAssembly.validate(wasm))throw new Error('Module WASM invalide.');
    status.dataset.execution='workers';
    reference=tracer(wasm);
    adapter=tracer(wasm);
  } catch {
    reference=adapter=undefined;
    document.querySelector('[name=mode][value=strict]').disabled=true;
  }
  if(signal.aborted)return;
  controls.addEventListener('input',event=>{
    if(event.target===guide){inspect();return;}
    request(event.target!==x);
  },{signal});
  reset.addEventListener('click',()=>restore(),{signal});
  byId('replay').addEventListener('click',()=>restore('high'),{signal});
  byId('replay-edge').addEventListener('click',()=>restore('edge'),{signal});
  for(const area of document.querySelectorAll('.frame')){
    let drag;
    area.addEventListener('pointerdown',e=>{
      if(!e.isPrimary||e.button!==0||controls.disabled)return;
      area.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,x:e.clientX,initial:x.valueAsNumber};
    },{signal});
    area.addEventListener('pointermove',e=>{
      if(drag?.id!==e.pointerId)return;
      const previous=x.value;
      x.value=drag.initial+4.8*(e.clientX-drag.x)/area.clientWidth;
      if(x.value!==previous)request(false);
    },{signal});
    area.addEventListener('lostpointercapture',()=>{drag=undefined;},{signal});
  }
  controls.disabled=false;
  restore();
}
window.addEventListener('pagehide',event=>{
  if(event.persisted)return;
  lifetime.abort();
  for(const {display} of renderers.values())display?.dispose();
  for(const {built} of graphs.values())built.dispose();
},{signal});
start().catch(error=>{if(!signal.aborted)fail(error);});
