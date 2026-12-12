import init,{OpticsView,primarySurfaces} from '../../build/leptos/scene.js';
import {rasterView,readWebGL} from './raster.js';

// The right renderer receives only the authored scene, never left-hand pixels.
// One Leptos owner per backend keeps each context alive across input changes.
export function createLeptosComparison(signal) {
  const views=new Map();
  const channel=new MessageChannel();
  const settle=()=>new Promise(resolve=>{
    channel.port1.onmessage=resolve;
    channel.port2.postMessage(null);
  });
  signal.addEventListener('abort',()=>{
    for(const entry of views.values()){
      entry.view.free();
      entry.raster?.dispose();
    }
    views.clear();
    channel.port1.close();
    channel.port2.close();
  },{once:true});
  async function render({kind,scene,width,height,samples}){
    await init();
    signal.throwIfAborted();
    const json=JSON.stringify(scene);
    let entry=views.get(kind);
    if(!entry){
      const host=document.createElement('div');
      const raster=kind==='raster'?rasterView():null;
      entry={host,raster};
      entry.view=new OpticsView(host,json,width,height,samples,!!raster,(canvas,source,w,h)=>{
        entry.rasterPixels=raster.render(canvas,JSON.parse(source),w,h);
        return ()=>{}; // The view below owns the retained raster context.
      });
      views.set(kind,entry);
    }else{
      entry.view.update(json,width,height,samples);
    }
    // Read after Leptos flushes all signal writes, before starting another job.
    await settle();
    signal.throwIfAborted();
    const canvas=entry.host.querySelector('canvas');
    const error=entry.host.querySelector('[role=status]')?.textContent;
    if(!canvas||error||canvas.width!==width||canvas.height!==height)
      throw new Error(error||'Vue Leptos indisponible.');
    const rgba=entry.raster?entry.rasterPixels:readWebGL(canvas,width,height);
    if(!rgba||rgba.length!==width*height*4)throw new Error('Image Leptos incomplète.');
    // Only the central hit is needed for the region counters and depth view.
    const words=primarySurfaces(json,width,height), n=width*height;
    return {rgba,ids:words.subarray(0,n),depth:new Float32Array(words.buffer,words.byteOffset+n*4,n)};
  }
  return render;
}
