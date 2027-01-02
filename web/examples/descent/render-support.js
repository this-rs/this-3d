// A canvas keeps the first context it returns. Relax the framebuffer
// requirements only on a failed request, never replace a usable context.
const profiles=[
  {antialias:true,stencil:true,powerPreference:'high-performance'},
  {antialias:true,stencil:true,powerPreference:'default'},
  // The terrain shader can mask overlaps without a stencil attachment.
  {antialias:true,stencil:false,powerPreference:'default'},
  {antialias:false,stencil:true,powerPreference:'default'},
  {antialias:false,stencil:false,powerPreference:'default'},
];

function failure(kind,message){
  return Object.assign(new Error(message),{kind});
}

export function contextLost(reason){
  return failure('lost',reason||'WebGL context lost');
}

// Keep the same canvas, view and terrain. Three rebuilds its GL resources
// on restoration and the flight invalidates its cached render targets.
// Only an unrecovered loss should hand the player to another renderer.
export function watchContext(canvas,{pause,resume,fail,slow,timeout=4000}){
  let timer,driverReason;
  function stop(){
    clearTimeout(timer);
    timer=undefined;
    canvas.removeEventListener('webglcontextlost',lost);
    canvas.removeEventListener('webglcontextrestored',restored);
  }
  function failed(error){
    stop();
    fail(error);
  }
  function suspend(reason){
    // If isContextLost() led the asynchronous event, retain the browser's
    // own explanation when it arrives instead of replacing it with null.
    if(reason)driverReason=reason;
    if(timer!==undefined)return;
    // The browser may still restore this exact context after our UI
    // deadline. Keep listening while the player offers a manual retry.
    timer=setTimeout(()=>{
      if(!slow)return failed(contextLost(driverReason));
      try{slow(driverReason);}catch(error){failed(error);}
    },timeout);
    try{pause(reason);}catch(error){failed(error);}
  }
  function lost(event){
    event.preventDefault(); // WebGL requires this to permit restoration.
    suspend(event.statusMessage);
  }
  function restored(){
    if(timer===undefined)return;
    clearTimeout(timer);
    timer=undefined;
    driverReason=undefined;
    try{resume();}catch(error){failed(error);}
  }
  canvas.addEventListener('webglcontextlost',lost);
  canvas.addEventListener('webglcontextrestored',restored);
  // GL calls may fail synchronously before the browser posts the event.
  // Never synthesize an event or force a reset on a live driver.
  stop.suspend=suspend;
  return stop;
}

// Three may already have cancelled a loss during asynchronous loading,
// or we may be between getContext() and Three's first event listener.
export function waitForRestore(canvas,stage,notify){
  return new Promise((resolve,reject)=>{
    const stop=watchContext(canvas,{
      pause:()=>notify?.(stage,false),
      slow:notify?reason=>notify(stage,true,reason):undefined,
      timeout:notify?4000:15000,
      resume(){stop();resolve();},
      fail:reject,
    });
    stop.suspend();
  });
}

function shaderError(gl,program,vertex,fragment){
  if(gl.isContextLost())throw contextLost();
  // Three otherwise logs the link error and continues with an invalid
  // program. Propagate it through the player's normal render error path.
  const log=[gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),
    gl.getShaderInfoLog(fragment)].filter(Boolean).join('\n');
  throw failure('shader',log||'GLSL link failed');
}

// Exact first request of the last standalone WebGL-only release, 14e6ca4e.
// A failed request with a different preference must not precede it.
const original={antialias:true,alpha:false,stencil:true,powerPreference:'high-performance'};
const strict=profiles.slice(0,2).map(p=>({...p,failIfMajorPerformanceCaveat:true}));
const deviceProfiles=[original,...strict,profiles[1],{...profiles[1],powerPreference:'low-power'}];

// WebGL exposes no hardware guarantee. On the compatibility attempts
// require a recognizable unmasked GPU, not just "ANGLE" or "Metal".
// Recheck the same condition after context restoration.
const strictContexts=new WeakMap();
const cpuDriver=/swiftshader|llvmpipe|softpipe|software|basic render|lavapipe|swrast|gdi generic|cpu raster|\bwarp\b/i;
const gpuDriver=/\b(?:Apple (?:GPU|[AM]\d+[XZ]?)|NVIDIA|GeForce|Quadro|Radeon|Intel[^,]*(?:Graphics|Iris|Arc)|Adreno|Mali|PowerVR|Xclipse|Immortalis|VideoCore)\b/i;
export function rendererInfo(gl){
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  const name=gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)||'';
  const software=cpuDriver.test(name);
  return {name,software,identified:!!debug&&!software&&gpuDriver.test(name),compatibility:strictContexts.get(gl)===false};
}

export function checkDevice(gl){
  const attrs=gl.getContextAttributes();
  if(!attrs||gl.isContextLost())throw contextLost();
  const info=rendererInfo(gl);
  if(info.software)throw failure('software',info.name);
  if(info.compatibility&&!info.identified)throw failure('unverified',info.name||'WebGL 2');
  const samples=gl.getParameter(gl.SAMPLES);
  const hdr=!!gl.getExtension('EXT_color_buffer_float');
  if(!attrs.antialias||!attrs.stencil||!(samples>=4)||!hdr)
    throw failure('quality','WebGL 2 · MSAA '+(attrs.antialias?samples:0)+'× · stencil '+(attrs.stencil?'oui':'non')+' · EXT_color_buffer_float '+(hdr?'oui':'non'));
}

export function createNadirRenderer(canvas,Renderer,{gpuOnly=false,backendRetry}={}){
  if(!gpuOnly)return openRenderer(canvas,Renderer,profiles,false);
  try{
    return openRenderer(canvas,Renderer,deviceProfiles,true,backendRetry);
  }catch(error){
    // A masked adapter is not proof of hardware. A canvas that has
    // returned a context ignores all subsequent creation attributes,
    // so only a new canvas can actually request a strict context.
    if(error.kind==='unverified'&&canvas.cloneNode){
      const other=canvas.cloneNode(false);
      let result;
      try{result=openRenderer(other,Renderer,strict,true);}
      catch(next){
        if(next.kind==='unavailable'||next.kind==='disabled')throw error;
        if(next.kind==='lost')next.canvas=other;
        throw next;
      }
      canvas.replaceWith(other);
      return result;
    }
    throw error;
  }
}

// Chromium may report this for a process with no graphics backend.
// "Sandboxed = yes" alone is normal, including on hardware GPUs.
const backendDisabled=message=>/\bGL_(?:VENDOR|RENDERER)\s*=\s*Disabled\b/i.test(message);

function openRenderer(canvas,Renderer,requests,gpuOnly,backendRetry){
  const reasons=new Set();
  let exceptions=0,disabled=false;
  const report=event=>{
    if(!event.statusMessage)return;
    reasons.add(event.statusMessage);
    disabled||=backendDisabled(event.statusMessage);
  };
  canvas.addEventListener('webglcontextcreationerror',report);
  try{
    for(const profile of requests){
      // When the backend remains disabled, try each other power preference
      // only once. A masked result still gets its own fresh strict canvas.
      if(backendRetry==='resume'&&disabled&&profile.failIfMajorPerformanceCaveat)continue;
      // Three defaults to an RGBA canvas. Foliage MSAA coverage must
      // not be applied a second time over the page or in an exported PNG.
      const options={...profile,alpha:false};
      let context;
      try{context=canvas.getContext('webgl2',options);}
      catch(error){exceptions++;reasons.add(String(error));}
      if(!context){
        // A disabled graphics backend cannot be fixed by changing the
        // framebuffer in a tight loop. Let the player yield before retrying.
        if(backendRetry==='defer'&&disabled)break;
        continue;
      }
      const actual=context.getContextAttributes();
      if(!actual||context.isContextLost())throw contextLost();
      if(gpuOnly){
        // A restored canvas returns its original context even when asked
        // for different attributes. Never demote a strict context to a
        // compatibility probe and discard it just because its name is hidden.
        if(!strictContexts.has(context))
          strictContexts.set(context,!!(actual.failIfMajorPerformanceCaveat??options.failIfMajorPerformanceCaveat));
        try{checkDevice(context);}
        catch(error){
          if(error.kind==='unverified'&&canvas.cloneNode){
            try{context.getExtension('WEBGL_lose_context')?.loseContext();}catch{}
          }
          throw error;
        }
      }
      try{
        const renderer=new Renderer({canvas,context,...options,
          antialias:actual.antialias,stencil:actual.stencil});
        renderer.debug.onShaderError=shaderError;
        return {renderer,context,canvas,stencil:actual.stencil};
      }catch(error){
        if(context.isContextLost())throw contextLost();
        throw failure('renderer',String(error));
      }
    }
    const message=[...reasons].join('\n')||'WebGL 2 unavailable';
    const error=failure(backendDisabled(message)?'disabled':'unavailable',message);
    error.creationThrew=exceptions===requests.length;
    throw error;
  }finally{
    canvas.removeEventListener('webglcontextcreationerror',report);
  }
}

export function explanation(error){
  const message=String(error?.message??error);
  if(error?.kind==='lost')return 'Le navigateur a perdu le contexte graphique. Ferme les autres vues 3D et réessaie.';
  if(error?.kind==='disabled')return 'Le navigateur signale un rendu graphique désactivé lors de la création du contexte WebGL 2.';
  if(error?.kind==='unverified')return 'WebGL 2 répond, mais le navigateur ne permet pas de confirmer l’utilisation d’un GPU matériel.';
  if(error?.kind==='software')return 'Le contexte fourni par le navigateur utilise un rendu logiciel.';
  if(error?.kind==='quality')return 'Le pilote ne fournit pas toutes les fonctions requises pour le rendu HDR avec anticrénelage 4×.';
  if(error?.kind==='unavailable')return 'WebGL 2 est indisponible avec les réglages de Nadir.';
  if(error?.kind==='shader'||/shader|GLSL/i.test(message))
    return 'Le pilote graphique n’a pas pu compiler ou lier un shader. Essaie un navigateur ou un pilote à jour.';
  if(error?.kind==='renderer')return 'WebGL 2 est disponible, mais le rendu 3D n’a pas pu démarrer.';
  if(/worker/i.test(message))return 'La préparation du relief en arrière-plan a échoué. Ouvre la démo dans un onglet du navigateur.';
  if(error?.target?.tagName==='IMG'||error?.name==='NetworkError')
    return 'Une ressource de la scène n’a pas pu être chargée. Vérifie les fichiers de la démo.';
  return 'Le rendu 3D a été interrompu. Consulte le diagnostic avant de réessayer.';
}

export function showRecording(video,note,reducedMotion){
  video.muted=true;
  video.hidden=false;
  const paused=()=>{note.textContent='Appuie sur Lecture pour voir la traversée.';};
  const failed=()=>{note.textContent='La vidéo est indisponible dans ce lecteur.';};
  video.onplaying=()=>{note.textContent='';};
  video.onerror=failed;
  if(video.error)return failed();
  if(reducedMotion)return paused();
  // Even muted autoplay may be blocked in an embedded or offline viewer.
  // Leave native controls usable with a keyboard and on touch screens.
  const blocked=error=>video.error||error?.name==='NotSupportedError'?failed():paused();
  try{video.play()?.catch(blocked);}
  catch(error){blocked(error);}
}

// A small, independent control test on startup failure only. Never pass
// this default framebuffer to Three. No geometry or frames are submitted.
export function standardWebGL(canvas,report=()=>{}){
  let gl,disabled=false;
  const reason=event=>{
    if(!event.statusMessage)return;
    disabled||=backendDisabled(event.statusMessage);
    report(event.statusMessage);
  };
  canvas.addEventListener?.('webglcontextcreationerror',reason);
  try{
    canvas.width=canvas.height=2;
    gl=canvas.getContext('webgl2');
    if(!gl)return disabled?'disabled':'absent';
    if(gl.isContextLost())return 'lost';
    const {software}=rendererInfo(gl);
    return gl.isContextLost()?'lost':software?'software':'available';
  }catch(error){
    report(String(error));
    return gl?'unreadable':'exception';
  }finally{
    canvas.removeEventListener?.('webglcontextcreationerror',reason);
    try{gl?.getExtension('WEBGL_lose_context')?.loseContext();}catch{} // Context may already be lost.
  }
}
