import {missingShapes,primeShape} from './timber.js';
import {nearGround,restoreTiles} from './geography.js';
import {buffers} from './worker-buffers.js';

function workerURL(packed,embedded){
  return embedded?URL.createObjectURL(new Blob([__NADIR_WORKER__],{type:'text/javascript'})):
    new URL(packed?__NADIR_WORKER__.url:'./terrain-worker.js',document.baseURI);
}

// Only packed workers have Three and the same tree library as the player.
// A single speculative pass is owned by this site, never by the next one.
export function primeStand(origin,prepared,trees,receive){
  if(typeof __NADIR_WORKER__==='undefined'||typeof Worker!=='function'||
    !prepared?.forest?.packed?.length||!prepared.grove||!prepared.trees)return;
  const embedded=typeof __NADIR_WORKER__==='string';
  let url,worker;
  function stop(){
    if(!worker)return;
    worker.terminate();
    worker=undefined;
  }
  try{
    url=workerURL(true,embedded);
    worker=new Worker(url);
    worker.onerror=event=>{event.preventDefault();stop();};
    worker.onmessageerror=stop;
    worker.onmessage=({data:{entries,shape}})=>{
      if(!worker)return;
      if(shape)primeShape(trees,shape);
      else if(entries)receive(entries);
      else stop();
    };
    const {packed}=prepared.forest,{stand}=prepared.grove,{all,grid}=prepared.trees;
    const {lat,lon,generation}=origin;
    // Transfer only a fresh local prefix. The renderer retains every
    // original array, including the immutable, shared tree templates.
    const ground=nearGround(prepared.data);
    worker.postMessage({job:'clearance',lat,lon,generation,
      stand:{packed,stand,all,grid,trees:[...trees],ground,jobs:missingShapes(trees)}},Array.from(buffers(ground)));
    return stop;
  }catch{stop();}finally{if(embedded&&url)URL.revokeObjectURL(url);}
}

// Limit core occupancy so input, animation and the old globe can keep
// running. Each flight owns its workers. Cancellation stops CPU work too.
export async function prepareSite({lat,lon,generation=0},{x,y,z},signal,{planet=false}={}){
  signal?.throwIfAborted();
  if(typeof Worker!=='function')return;
  const packed=typeof __NADIR_WORKER__!=='undefined';
  // A desktop build supplies a sibling script under worker-src 'self'.
  // The self-contained HTML instead carries a string of worker code.
  const embedded=packed&&typeof __NADIR_WORKER__==='string';
  const url=workerURL(packed,embedded);
  const workers=[],result={};
  const cores=navigator.hardwareConcurrency||4;
  const count=packed&&cores>=6?4:Math.max(1,Math.min(3,cores-1));
  // The mesh worker can hand the lower rings directly to the material
  // worker via a transferable port. On smaller devices all geometry
  // stays on one worker, so a dependent job never blocks its producer.
  const link=packed&&count>=3&&typeof MessageChannel!=='undefined'?new MessageChannel():null;
  // The packed materials job already builds the forest and grove.
  // Share the lighter lighting job once, without starting another worker.
  const jobs=packed?['mesh','relief','materials',planet?'light+planet':'light']:['mesh','relief','light'];
  const page=globalThis.document;
  let abort,failedLoad,blocked=false,started=false;
  function violation(event){
    if(event.disposition!=='enforce'||event.effectiveDirective!=='worker-src')return;
    // Browsers can redact an opaque URL down to just its scheme.
    const source=event.blockedURI;
    if(source===String(url)||embedded&&(source==='blob'||source==='blob:'))blocked=true;
  }
  try{
    // A sandbox can expose Worker but forbid starting it.
    page?.addEventListener('securitypolicyviolation',violation);
    try{
      for(let i=0;i<count;i++)workers.push(packed?new Worker(url):new Worker(url,{type:'module'}));
    }catch(error){
      signal?.throwIfAborted();
      if(error?.name==='SecurityError'||/content security policy|\bCSP\b/i.test(error?.message))return;
      throw error;
    }
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal?.addEventListener('abort',abort,{once:true});
      let remaining=jobs.length;
      for(const worker of workers){
        function next(){
          if(!jobs.length)return;
          const job=jobs.shift();
          const port=job==='mesh'?link?.port1:job==='materials'?link?.port2:undefined;
          worker.postMessage({job,lat,lon,generation,sun:{x,y,z},port},port?[port]:[]);
        }
        worker.onerror=e=>{
          const error=new Error(e.message||'Terrain worker unavailable');
          if(started||e.message||e.error||e.lineno||e.filename)return reject(error);
          // A denied script load can dispatch a plain error event before
          // its CSP report. Require both signals, never swallow a job error.
          failedLoad??=setTimeout(()=>blocked&&!started?resolve():reject(error),0);
        };
        worker.onmessageerror=()=>reject(new Error('Invalid terrain data'));
        worker.onmessage=({data:{payload,error}})=>{
          started=true;
          if(error)return reject(new Error(error));
          try{
            if(payload.tiles?.rows)payload.tiles=restoreTiles(payload.tiles);
            Object.assign(result,payload);
            if(--remaining===0)resolve(result);
            else next();
          }catch(error){reject(error);}
        };
        next();
      }
    });
  }finally{
    clearTimeout(failedLoad);
    page?.removeEventListener('securitypolicyviolation',violation);
    signal?.removeEventListener('abort',abort);
    for(const worker of workers)worker.terminate();
    link?.port1.close();
    link?.port2.close();
    if(embedded)URL.revokeObjectURL(url);
  }
}

// Speculate on exactly one stopped reticle. A flight can adopt the
// in-progress work (and its cancellation token) without restarting it.
// No view or GPU state is installed until the player commits the trip.
export function createApproach(build,delay=320){
  let candidate;
  function same(site){
    return candidate&&candidate.site.lat===site.lat&&candidate.site.lon===site.lon&&
      (candidate.site.generation??0)===(site.generation??0);
  }
  function cancel(){
    if(!candidate)return;
    const stale=candidate;
    candidate=undefined;
    clearTimeout(stale.timer);
    stale.controller.abort();
    stale.promise?.then(view=>view.dispose(),()=>{});
  }
  function start(item){
    item.promise=build(item.site,item.controller.signal);
    // Speculative failure leaves the active site untouched. A subsequent
    // explicit navigation can retry and report a failure to the player.
    item.promise.catch(()=>{if(candidate===item)candidate=undefined;});
    return item;
  }
  function anticipate(site){
    if(site&&same(site))return;
    cancel();
    if(!site)return;
    const item=candidate={site,controller:new AbortController()};
    item.timer=setTimeout(()=>start(item),delay);
  }
  function take(site){
    if(same(site)){
      const item=candidate;
      candidate=undefined;
      clearTimeout(item.timer);
      return item.promise?item:start(item);
    }
    cancel();
    return start({site,controller:new AbortController()});
  }
  return {anticipate,take,cancel};
}
