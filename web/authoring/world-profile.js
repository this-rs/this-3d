// What a running game costs besides the wall time of its steps: the GPU, by
// pass, and memory. Where the time of a step goes is told by the world itself
// (`createWorld(document, {profile: clock})`). Nothing here imports the engine.

/** The timer queries of a WebGL 2 context, or `{ext: null}` when it has none that count. */
export function elapsedTimer(gl){
  const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if(!ext)return {ext:null,counterBits:null};
  const bits=gl.getQuery(ext.TIME_ELAPSED_EXT,ext.QUERY_COUNTER_BITS_EXT);
  return bits>0?{ext,counterBits:bits}:{ext:null,counterBits:bits??null};
}
const middle=list=>{const sorted=[...list].sort((a,b)=>a-b);return sorted[sorted.length>>1];};

/**
 * Times what the GPU does for each named pass. `time(name, draw)` runs `draw`
 * inside a query; `poll()`, once a frame, reads the queries that are ready and
 * never waits for one. When the GPU was interrupted, every query under way is
 * thrown away: its number would mean nothing.
 */
export function createGpuTimer(gl,{keep=240,pending=64}={}){
  if(!Number.isInteger(keep)||keep<1||!Number.isInteger(pending)||pending<1)throw new RangeError('gpu timer: invalid limits');
  const waiting=[], passes=new Map(), counts={discarded:0,skipped:0};
  let {ext}=elapsedTimer(gl), running=false, lost=gl.isContextLost(), disposed=false;
  const drop=()=>{counts.discarded+=waiting.length;for(const {query} of waiting.splice(0))gl.deleteQuery(query);};
  // Reading the flag clears it: whatever came before this timer is not its business.
  if(ext&&!lost)gl.getParameter(ext.GPU_DISJOINT_EXT);
  // A context that is lost takes its queries with it; one that comes back has none of them, and another extension.
  const onLost=()=>{lost=true;counts.discarded+=waiting.splice(0).length;}, onBack=()=>{lost=false;({ext}=elapsedTimer(gl));};
  gl.canvas?.addEventListener?.('webglcontextlost',onLost);gl.canvas?.addEventListener?.('webglcontextrestored',onBack);
  return {
    get supported(){return ext!==null;},
    /** Runs `draw` and returns what it returns, timed when it can be. One pass at a time: queries do not nest. */
    time(name,draw){
      if(!ext||disposed||lost||gl.isContextLost())return draw();
      if(running)throw new Error('gpu timer: a pass is already being timed');
      // Never more under way than this: a page that forgets to poll must not hoard queries.
      const query=waiting.length<pending?gl.createQuery():null;
      if(!query){counts.skipped++;return draw();}
      running=true;
      gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
      try{return draw();}
      finally{gl.endQuery(ext.TIME_ELAPSED_EXT);running=false;waiting.push({name,query});}
    },
    /** How many passes were read. */
    poll(){
      if(!ext||disposed||!waiting.length)return 0;
      if(gl.isContextLost()){onLost();return 0;}
      const ready=[];
      while(waiting.length){
        const there=gl.getQueryParameter(waiting[0].query,gl.QUERY_RESULT_AVAILABLE);
        // Deleted by whoever cleans the context, as a scene does when it is taken down: it will never be ready.
        if(there===null){waiting.shift();counts.discarded++;continue;}
        if(!there)break;
        const {name,query}=waiting.shift(), nanoseconds=gl.getQueryParameter(query,gl.QUERY_RESULT);
        gl.deleteQuery(query);
        ready.push([name,nanoseconds]);
      }
      if(gl.getParameter(ext.GPU_DISJOINT_EXT)){counts.discarded+=ready.length;drop();return 0;}
      for(const [name,nanoseconds] of ready){
        let list=passes.get(name);
        if(!list)passes.set(name,list=[]);
        list.push(nanoseconds/1e6);
        if(list.length>keep)list.shift();
      }
      return ready.length;
    },
    /** Milliseconds by pass over the last `keep` readings, and what was not read. */
    report(){
      return {status:!ext?'unsupported':lost?'context-lost':'ok',pending:waiting.length,...counts,
        passes:Object.fromEntries([...passes].map(([name,list])=>[name,{samples:list.length,last:list.at(-1),median:middle(list),most:Math.max(...list)}]))};
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      gl.canvas?.removeEventListener?.('webglcontextlost',onLost);gl.canvas?.removeEventListener?.('webglcontextrestored',onBack);
      if(ext&&!gl.isContextLost())drop();
    },
  };
}

/**
 * Follows the memory of every WebAssembly module instantiated from now on, the
 * physics among them: call it before the first world is created. Such a memory
 * grows and never shrinks, so its size is the most that was ever needed.
 * `scope` is the object that holds `WebAssembly`.
 */
export function watchWasmMemory(scope=globalThis){
  const {WebAssembly:wasm}=scope, memories=new Set(), names=['instantiate','instantiateStreaming'], original={};
  const note=instance=>{for(const value of Object.values(instance?.exports??{}))if(value instanceof wasm.Memory)memories.add(value);};
  for(const name of names){
    if(typeof wasm[name]!=='function')continue;
    original[name]=wasm[name];
    wasm[name]=(...args)=>{
      const made=original[name].apply(wasm,args);
      // An instance, or a module and its instance: the caller gets the very promise it would have had.
      made.then(result=>note(result instanceof wasm.Instance?result:result?.instance),()=>{});
      return made;
    };
  }
  return {
    /** Bytes held by all of them now. */
    bytes:()=>[...memories].reduce((sum,memory)=>sum+memory.buffer.byteLength,0),
    get count(){return memories.size;},
    /** Watch no more; what was seen is still counted. */
    stop(){for(const name of Object.keys(original))wasm[name]=original[name];},
  };
}

/**
 * The JavaScript heap, as the host tells it: `{bytes, source}`, or null when it
 * does not. Browsers round it, delay it or keep it to themselves; a page that
 * is cross-origin isolated can ask for the whole of its memory.
 */
export async function readHeap(scope=globalThis){
  const {process:node,performance:clock,crossOriginIsolated}=scope;
  if(typeof node?.memoryUsage==='function'){const {heapUsed,arrayBuffers=0}=node.memoryUsage();return {bytes:heapUsed+arrayBuffers,source:'process.memoryUsage'};}
  if(crossOriginIsolated&&typeof clock?.measureUserAgentSpecificMemory==='function')
    try{return {bytes:(await clock.measureUserAgentSpecificMemory()).bytes,source:'measureUserAgentSpecificMemory'};}catch{}
  return Number.isFinite(clock?.memory?.usedJSHeapSize)?{bytes:clock.memory.usedJSHeapSize,source:'performance.memory'}:null;
}
