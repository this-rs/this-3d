import {createOpticsRenderer} from '../../src/optics.js';
import {validateSceneV2} from '../../src/scene-schema.js';

const byId=id=>document.getElementById(id);
const [three,rust,guide,controls,ior,x,transmission,history,reset,status]=
  ['three','rust','guide','controls','ior','position','transmission','history','reset','status'].map(byId);
const {width,height}=rust;
const number=new Intl.NumberFormat('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2});
const lifetime=new AbortController(), {signal}=lifetime;
let gpu, cpu, frameId, frame=0, clearHistory=true;
let original, context, rgba;

async function local(path) {
  const response=await fetch(path,{signal});
  if(!response.ok)throw new Error('Fichier introuvable — '+path);
  return response;
}
function dispose() {
  lifetime.abort();
  cancelAnimationFrame(frameId);
  gpu?.dispose();
  cpu?.dispose();
}
function unavailable(canvas,error) {
  const message=canvas.nextElementSibling;
  message.className='error';
  message.textContent='Vue indisponible — '+error.message;
  canvas.hidden=true;
  if(canvas===three) {
    gpu?.dispose();
    gpu=undefined;
  } else {
    cpu?.dispose();
    cpu=undefined;
    history.disabled=guide.disabled=true;
  }
}
function fail(error) {
  dispose();
  controls.disabled=guide.disabled=true;
  status.dataset.state='error';
  status.textContent='Erreur — '+error.message;
}

const captions={
  color:rust.nextElementSibling.textContent,
  depth:'La profondeur de la première surface va du clair au sombre, de 3 à 9 m sur l’axe de la caméra.',
  motion:'Déplacez la sphère. Le vecteur pointe vers le pixel précédent, à gauche en turquoise et à droite en orange.',
};

// Mirror the Rust rgba8 transfer curve, including its f32 rounding.
const f=Math.fround;
function srgb(v) {
  const s=v<=f(.0031308) ? f(f(12.92)*v)
    : f(f(f(1.055)*f(Math.min(1,v)**f(1/2.4)))-f(.055));
  return Math.round(f(255*s));
}

// Highlight the largest absolute sRGB channel difference. A faint rendering
// of the scene locates the subject even when every pixel is unchanged.
function difference(image,color) {
  let changed=0;
  for(let i=0,j=0;i<color.length;i+=3,j+=4) {
    const delta=Math.max(
      Math.abs(srgb(color[i])-rgba[j]),
      Math.abs(srgb(color[i+1])-rgba[j+1]),
      Math.abs(srgb(color[i+2])-rgba[j+2]),
    );
    if(delta>0)changed++;
    const strength=Math.min(1,96*delta/255);
    const base=(rgba[j]+rgba[j+1]+rgba[j+2])/14*(1-strength);
    image.data[j]=base+255*strength;
    image.data[j+1]=base+155*strength;
    image.data[j+2]=base+72*strength;
    image.data[j+3]=255;
  }
  const count=changed.toLocaleString('fr-FR')+(changed>1?' pixels modifiés':' pixel modifié');
  return count+' en orange (écart ×96). Coupez la transmission, réglez l’historique à 95 % puis déplacez la sphère.';
}

// Diagnostics read the most recent committed guides. Switching views must
// preserve the displacement of the last pair of rendered frames.
function presentRust() {
  const mode=guide.value;
  const image=new ImageData(width,height);
  let caption=captions[mode];
  if(mode==='color')image.data.set(rgba);
  else if(mode==='difference')caption=difference(image,cpu.guides().color);
  else {
    const {motion,depth}=cpu.guides();
    for(let i=0;i<depth.length;i++) {
      const j=4*i;
      if(mode==='depth') {
        const d=depth[i]>0?Math.max(0,Math.min(1,(9-depth[i])/6)):0;
        image.data[j]=225*d;
        image.data[j+1]=245*d;
        image.data[j+2]=255*d;
      } else {
        const dx=motion[2*i],dy=motion[2*i+1];
        const weight=Math.min(1,Math.hypot(dx,dy)/3);
        const base=(rgba[j]+rgba[j+1]+rgba[j+2])/14*(1-weight);
        image.data[j]=base+(dx<0?72:255)*weight;
        image.data[j+1]=base+(dx<0?240:139)*weight;
        image.data[j+2]=base+(dx<0?220:64)*weight;
      }
      image.data[j+3]=255;
    }
  }
  context.putImageData(image,0,0);
  rust.nextElementSibling.textContent=caption;
}

function draw() {
  frameId=undefined;
  const scene=structuredClone(original);
  const lens=scene.nodes.find(n=>n.id==='lens');
  const glass=scene.materials.find(m=>m.id===lens.material);
  lens.position[0]=x.valueAsNumber;
  glass.ior=ior.valueAsNumber;
  if(!transmission.checked) {
    glass.transmission=0;
    delete glass.thickness;
    delete glass.attenuationColor;
    delete glass.attenuationDistance;
  }
  validateSceneV2(scene);
  if(gpu) {
    try {
      // Reuse the GPU scene. Its attenuation uniforms are inactive when
      // transmission is zero. Three recompiles when that threshold changes.
      const object=gpu.objects.get(lens.id);
      object.position.fromArray(lens.position);
      object.material.ior=glass.ior;
      object.material.transmission=glass.transmission;
      object.material.thickness=glass.thickness??0;
      gpu.render();
    } catch(error) { unavailable(three,error); }
  }
  if(cpu) {
    try {
      rgba=cpu.render(scene,width,height,{historyWeight:history.valueAsNumber,reset:clearHistory});
      clearHistory=false;
      presentRust();
      guide.disabled=false;
    } catch(error) { unavailable(rust,error); }
  }
  if(!gpu && !cpu) throw new Error('Aucun moteur disponible.');
  Object.assign(status.dataset,{state:cpu&&gpu?'ready':'partial',frame:++frame,
    ior:glass.ior,x:lens.position[0],transmission:transmission.checked?'on':'off'});
  status.textContent=cpu&&gpu?'Calcul local':cpu?'Rust seul':'Three.js seul';
}

function requestDraw(resetHistory) {
  clearHistory ||= resetHistory;
  ior.disabled=!transmission.checked;
  byId('index-value').value=number.format(ior.valueAsNumber);
  byId('position-value').value=number.format(x.valueAsNumber)+' m';
  byId('history-value').value=Math.round(history.valueAsNumber*100)+' %';
  if(frameId===undefined)frameId=requestAnimationFrame(()=>{
    try { draw(); } catch(error) { fail(error); }
  });
}

async function start() {
  original=validateSceneV2(await (await local('./scene.json')).json());
  const [webgl,wasm]=await Promise.allSettled([
    import('../../src/scene-v2.js'),
    local('../../build/optics.wasm').then(r=>r.arrayBuffer()).then(b=>createOpticsRenderer(new Uint8Array(b))),
  ]);
  if(signal.aborted) {
    if(wasm.status==='fulfilled')wasm.value.dispose();
    return;
  }
  try {
    if(webgl.status==='rejected')throw webgl.reason;
    gpu=webgl.value.mountSceneV2(three,original);
    gpu.resize(width,height);
    three.addEventListener('webglcontextrestored',()=>gpu?.render(),{signal});
  } catch(error) { unavailable(three,error); }
  try {
    if(wasm.status==='rejected')throw wasm.reason;
    cpu=wasm.value;
    context=rust.getContext('2d');
    if(!context)throw new Error('Canvas 2D indisponible.');
    guide.addEventListener('change',presentRust,{signal});
  } catch(error) { unavailable(rust,error); }
  const lens=original.nodes.find(n=>n.id==='lens');
  function restore() {
    x.value=lens.position[0];
    ior.value=original.materials.find(m=>m.id===lens.material).ior;
    history.value=0;
    transmission.checked=true;
    guide.value='color';
    requestDraw(true);
  }
  controls.addEventListener('input',event=>requestDraw(event.target!==x),{signal});
  reset.addEventListener('click',restore,{signal});
  controls.disabled=false;
  restore();
}
window.addEventListener('pagehide',event=>{if(!event.persisted)dispose();},{signal});
start().catch(error=>{if(!signal.aborted)fail(error);});
