import {test} from 'node:test';
import {deepEqual,equal,match,throws} from 'node:assert/strict';
import {createNadirRenderer,explanation,showRecording,watchContext,waitForRestore,rendererInfo,checkDevice,standardWebGL} from '../examples/descent/render-support.js';

class Renderer {
  constructor(options){this.options=options;this.debug={};}
}
function fixture(accept=()=>true){
  const attempts=[],canvas=new EventTarget();
  canvas.getContext=(type,options)=>{
    equal(type,'webgl2');
    attempts.push(options);
    if(!accept(options))return null;
    return {getContextAttributes:()=>options,isContextLost:()=>false};
  };
  return {canvas,attempts};
}

test('the first successful context preserves the full-quality opaque framebuffer',()=>{
  const {canvas,attempts}=fixture();
  const {context,renderer}=createNadirRenderer(canvas,Renderer);
  deepEqual(attempts,[{alpha:false,antialias:true,stencil:true,powerPreference:'high-performance'}]);
  equal(renderer.options.context,context);
  equal(renderer.options.canvas,canvas);
});

test('preserve MSAA or stencil whenever a constrained context allows it',()=>{
  for(const [count,antialias,stencil,accept] of [
    [2,true,true,options=>options.powerPreference==='default'],
    [3,true,false,options=>!options.stencil],
    [4,false,true,options=>{if(options.antialias)throw Error('MSAA unsupported');return true;}],
    [5,false,false,options=>!options.antialias&&!options.stencil]
  ]){
    const {canvas,attempts}=fixture(accept);
    const {renderer}=createNadirRenderer(canvas,Renderer);
    equal(attempts.length,count);
    equal(renderer.options.alpha,false);
    equal(renderer.options.antialias,antialias);
    equal(renderer.options.stencil,stencil);
  }
});

test('report context creation, loss and renderer errors separately',()=>{
  const {canvas}=fixture(()=>{
    canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'),{statusMessage:'No GPU'}));
    throw Error('Access denied');
  });
  throws(()=>createNadirRenderer(canvas,Renderer),error=>{
    equal(error.creationThrew,true);
    match(explanation(error),/WebGL 2 est indisponible/);
    match(error.message,/No GPU\nError: Access denied$/);
    return true;
  });
  canvas.getContext=()=>({getContextAttributes:()=>null});
  throws(()=>createNadirRenderer(canvas,Renderer),error=>/perdu/.test(explanation(error)));
  const valid=fixture();
  class Broken {constructor(){throw Error('resource unavailable');}}
  throws(()=>createNadirRenderer(valid.canvas,Broken),error=>/démarrer/.test(explanation(error)));
  equal(valid.attempts.length,1);
});

test('detect link failures with driver logs even when the browser silently drops MSAA',()=>{
  const {canvas}=fixture();
  const gl={getContextAttributes:()=>({antialias:false,stencil:false}),isContextLost:()=>false,
    getProgramInfoLog:()=>'link failed',getShaderInfoLog:s=>s};
  canvas.getContext=()=>gl;
  const {renderer}=createNadirRenderer(canvas,Renderer);
  equal(renderer.options.antialias,false);
  equal(renderer.options.stencil,false);
  throws(()=>renderer.debug.onShaderError(gl,{},'','fragment line 23'),error=>{
    match(explanation(error),/shader/);
    equal(error.message,'link failed\nfragment line 23');
    return true;
  });
});

test('the recording remains available with reduced motion and blocked autoplay',async()=>{
  let plays=0;
  const note={},video={hidden:true,play(){plays++;return Promise.reject(Error('Blocked'));}};
  showRecording(video,note,true);
  equal(video.hidden,false);
  equal(video.muted,true);
  equal(plays,0);
  match(note.textContent,/Lecture/);
  note.textContent='';
  showRecording(video,note,false);
  await Promise.resolve();
  equal(plays,1);
  match(note.textContent,/Lecture/);
  video.onplaying();
  equal(note.textContent,'');
  video.onerror();
  match(note.textContent,/indisponible/);
});

function lossFixture(t,resume){
  const canvas=new EventTarget(),calls=[];
  const stop=watchContext(canvas,{timeout:0,pause:()=>calls.push('paused'),
    resume:resume??(()=>calls.push('resumed')),fail:error=>calls.push(error)});
  t.after(stop);
  const lose=()=>canvas.dispatchEvent(Object.assign(new Event('webglcontextlost',{cancelable:true}),
    {statusMessage:'GPU reset'}));
  const restore=()=>canvas.dispatchEvent(new Event('webglcontextrestored'));
  return {calls,stop,lose,restore};
}

test('a live canvas survives repeated context losses and cancels outstanding timeouts',async t=>{
  const {calls,stop,lose,restore}=lossFixture(t);
  restore();
  for(let i=0;i<2;i++){
    equal(lose(),false); // Browser can restore the cancelled loss.
    equal(lose(),false);
    restore();
    restore();
  }
  lose();
  stop();
  equal(lose(),true);
  restore();
  await new Promise(resolve=>setTimeout(resolve,5));
  deepEqual(calls,['paused','resumed','paused','resumed','paused']);
});

test('a late restore resumes exactly once after the player offers a retry',async t=>{
  const canvas=new EventTarget(),calls=[];
  const stop=watchContext(canvas,{timeout:0,pause:()=>calls.push('paused'),
    slow:reason=>calls.push(reason),resume:()=>calls.push('resumed'),fail:error=>calls.push(error)});
  t.after(stop);
  // A draw threw before the browser posted the cancelable event.
  stop.suspend();
  equal(canvas.dispatchEvent(Object.assign(new Event('webglcontextlost',{cancelable:true}),
    {statusMessage:'GPU reset reported by the driver'})),false);
  await new Promise(resolve=>setTimeout(resolve,5));
  deepEqual(calls,['paused','GPU reset reported by the driver']);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  deepEqual(calls,['paused','GPU reset reported by the driver','resumed']);
});

test('startup guards losses both before the first event and while workers are pending',async()=>{
  for(const first of [true,false]){
    const canvas=new EventTarget(),calls=[];
    const loss=()=>canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
    if(!first)canvas.addEventListener('webglcontextlost',event=>event.preventDefault(),{once:true});
    if(!first)equal(loss(),false);
    const ready=waitForRestore(canvas,'startup',(...args)=>calls.push(args));
    if(first)equal(loss(),false);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await ready;
    deepEqual(calls,[['startup',false]]);
    equal(loss(),true);
  }
});

test('an unrecovered loss hands off once and ignores late restoration',async t=>{
  const {calls,lose,restore}=lossFixture(t);
  lose();
  await new Promise(resolve=>setTimeout(resolve,5));
  restore();
  lose();
  equal(calls.length,2);
  equal(calls[1].kind,'lost');
  equal(calls[1].message,'GPU reset');
});

test('a failed restart reports the real error and detaches the old canvas',t=>{
  const error=new Error('Render targets unavailable');
  const {calls,lose,restore}=lossFixture(t,()=>{throw error;});
  lose();
  restore();
  equal(lose(),true);
  deepEqual(calls,['paused',error]);
});

test('GPU-only mode preserves framebuffer quality starting with the 14e6ca4e request',()=>{
  const {canvas,attempts}=fixture(()=>false);
  throws(()=>createNadirRenderer(canvas,Renderer,{gpuOnly:true}),{kind:'unavailable'});
  deepEqual(attempts.map(p=>p.powerPreference),['high-performance','high-performance','default','default','low-power']);
  deepEqual(attempts.map(p=>p.failIfMajorPerformanceCaveat),[undefined,true,true,undefined,undefined]);
  for(const opts of attempts){
    equal(opts.antialias,true);
    equal(opts.stencil,true);
    equal(opts.alpha,false);
  }
});

test('reject known rasterizers or missing HDR/MSAA before constructing Three',()=>{
  const canvas=new EventTarget();
  let driver='GPU',samples=4,hdr=true,visible=true;
  const gl={SAMPLES:4,RENDERER:5,getParameter:id=>id===4?samples:driver,
    getContextAttributes:()=>({antialias:true,stencil:true}),isContextLost:()=>false,
    getExtension:id=>id==='EXT_color_buffer_float'?hdr:visible?{UNMASKED_RENDERER_WEBGL:6}:null};
  canvas.getContext=()=>gl;
  const start=()=>createNadirRenderer(canvas,Renderer,{gpuOnly:true});
  for(driver of ['Google SwiftShader','llvmpipe','Microsoft Basic Render Driver','ANGLE WARP','softpipe'])
    throws(start,{kind:'software'});
  driver='AMD Radeon';
  equal(start().context,gl);
  samples=2;
  throws(start,{kind:'quality'});
  samples=4;
  hdr=false;
  throws(start,{kind:'quality'});
  hdr=true;
  visible=false;
  driver='WebKit WebGL';
  throws(start,{kind:'unverified'});
});

test('a masked Mac adapter retries strict creation on a fresh canvas before binding Three',()=>{
  for(const allow of [false,true]){
    const {canvas,gl,start}=macContext('Apple GPU');
    gl.debug=false;
    const strict=new EventTarget(),calls=[];
    const get=gl.getExtension;
    gl.getExtension=id=>id==='WEBGL_lose_context'?{loseContext(){calls.push('released');}}:get(id);
    canvas.cloneNode=deep=>{equal(deep,false);return strict;};
    canvas.replaceWith=next=>{equal(next,strict);calls.push('swapped');};
    strict.getContext=(type,opts)=>{
      calls.push(opts.powerPreference);
      equal(type,'webgl2');
      equal(opts.failIfMajorPerformanceCaveat,true);
      return allow?{...gl}:null;
    };
    if(allow){
      const selected=start();
      equal(selected.canvas,strict);
      equal(selected.renderer.options.canvas,strict);
      equal(rendererInfo(selected.context).compatibility,false);
      deepEqual(calls,['released','high-performance','swapped']);
    }else{
      throws(start,{kind:'unverified'});
      deepEqual(calls,['released','high-performance','default']);
    }
  }
});

test('distinguish a disabled GL backend from a normal sandbox or a transient preference failure',()=>{
  const message='Could not create a WebGL context, VENDOR = 0xffff, DEVICE = 0xffff, GL_VENDOR = Disabled, GL_RENDERER = Disabled, Sandboxed = yes, ErrorMessage = BindToCurrentSequence failed: .';
  for(const [statusMessage,kind] of [[message,'disabled'],['Sandboxed = yes','unavailable']]){
    const {canvas}=fixture(()=>{
      canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'),{statusMessage}));
      return false;
    });
    throws(()=>createNadirRenderer(canvas,Renderer,{gpuOnly:true}),err=>{
      equal(err.kind,kind);
      equal(err.creationThrew,false);
      equal(err.message,statusMessage);
      if(kind==='disabled')match(explanation(err),/désactivé/);
      return true;
    });
  }
  const {canvas}=fixture(options=>{
    if(options.powerPreference==='default')return true;
    canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'),{statusMessage:message}));
    return false;
  });
  equal(createNadirRenderer(canvas,Renderer).renderer.options.powerPreference,'default');
});

function macContext(name,preference='high-performance'){
  const canvas=new EventTarget();
  const options=[];
  const gl={name,SAMPLES:1,RENDERER:2,samples:4,debug:true,
    getContextAttributes:()=>({antialias:true,stencil:true}),isContextLost:()=>false,
    getParameter:key=>key===1?gl.samples:key===2?'WebKit WebGL':gl.name,
    getExtension:id=>id==='WEBGL_debug_renderer_info'?(gl.debug?{UNMASKED_RENDERER_WEBGL:3}:null):
      id==='EXT_color_buffer_float'?{}:null};
  canvas.getContext=(type,opts)=>{
    equal(type,'webgl2');
    options.push(opts);
    if(!opts.failIfMajorPerformanceCaveat&&opts.powerPreference===preference)return gl;
    canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'),
      {statusMessage:'GL_VENDOR = Disabled, GL_RENDERER = Disabled, Sandboxed = yes, ErrorMessage = BindToCurrentSequence failed: .'}));
    return null;
  };
  return {canvas,gl,options,start:()=>createNadirRenderer(canvas,Renderer,{gpuOnly:true})};
}

test('a restored strict context with a masked name is never discarded on reopen',()=>{
  const {canvas,gl,start}=macContext('Apple GPU');
  gl.debug=false;
  const get=gl.getExtension;
  let releases=0;
  gl.getExtension=id=>id==='WEBGL_lose_context'?{loseContext(){releases++;}}:get(id);
  gl.getContextAttributes=()=>({antialias:true,stencil:true,failIfMajorPerformanceCaveat:true});
  canvas.getContext=()=>gl;
  canvas.cloneNode=()=>{throw new Error('must keep the restored canvas');};
  equal(start().context,gl);
  equal(rendererInfo(gl).compatibility,false);
  equal(releases,0);
});

test('a delayed retry preserves full quality and other power preferences on Mac',()=>{
  for(const name of ['high-performance','default','low-power']){
    const {canvas,gl,options}=macContext('Apple M4 Max',name);
    const get=canvas.getContext;
    canvas.getContext=()=>{
      canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'),{statusMessage:'GL_RENDERER = Disabled'}));
      return null;
    };
    throws(()=>createNadirRenderer(canvas,Renderer,{gpuOnly:true,backendRetry:'defer'}),{kind:'disabled'});
    canvas.getContext=get;
    equal(createNadirRenderer(canvas,Renderer,{gpuOnly:true,backendRetry:'resume'}).context,gl);
    equal(options.at(-1).powerPreference,name);
    for(const request of options)equal(request.antialias&&request.stencil&&!request.alpha,true);
  }
});

test('the 14e6ca4e request comes first and a refused preference does not veto another Mac GPU',()=>{
  for(const [name,preference,n] of [
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)','high-performance',1],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)','high-performance',1],
    ['Apple GPU','default',4],
    ['Intel(R) Iris(TM) Plus Graphics 655','low-power',5],
    ['AMD Radeon Pro 5500M OpenGL Engine','high-performance',1],
  ]){
    const {gl,options,start}=macContext(name,preference);
    const {context,renderer}=start();
    equal(context,gl);
    equal(options.length,n);
    deepEqual(options[0],{antialias:true,alpha:false,stencil:true,powerPreference:'high-performance'});
    equal(rendererInfo(context).compatibility,true);
    equal(renderer.options.antialias,true);
    equal(renderer.options.stencil,true);
    deepEqual(options.at(-1),{powerPreference:preference,antialias:true,stencil:true,alpha:false});
    checkDevice(gl);
    gl.debug=false;
    throws(()=>checkDevice(gl),{kind:'unverified'});
    gl.debug=true;
    gl.name='Apple GPU (software)';
    throws(()=>checkDevice(gl),{kind:'software'});
  }
});

test('reject hidden, generic and CPU renderers on original-profile retries before Three starts',()=>{
  for(const name of ['WebKit WebGL','ANGLE (Apple, Metal)','GPU','Mesa','Vulkan','']){
    throws(macContext(name).start,{kind:'unverified'});
  }
  for(const name of ['Apple M1 (SwiftShader)','Radeon (llvmpipe)','Intel Graphics (swrast)','GDI Generic','WARP']){
    throws(macContext(name).start,{kind:'software'});
  }
  const {start,gl}=macContext('Apple M1');
  gl.samples=2;
  throws(start,err=>err.kind==='quality'&&err.message.includes('MSAA 2×'));
});

test('baseline diagnostic uses an independent default context and immediately releases it',()=>{
  let released=0;
  const {gl}=macContext('Apple M4');
  const get=gl.getExtension;
  gl.getExtension=id=>id==='WEBGL_lose_context'?{loseContext(){released++;}}:get(id);
  const control={getContext(...args){deepEqual(args,['webgl2']);return gl;}};
  equal(standardWebGL(control),'available');
  gl.name='SwiftShader';
  equal(standardWebGL(control),'software');
  equal(released,2);
  equal(standardWebGL({getContext:()=>null}),'absent');
});

test('a standard probe distinguishes loss, a refused context and exceptions without retrying',()=>{
  const {gl}=macContext('Apple M4 Max');
  const log=[];
  let calls=0;
  const probe=get=>standardWebGL({getContext(){calls++;return get();}},s=>log.push(s));
  equal(probe(()=>null),'absent');
  equal(probe(()=>{throw Error('blocked');}),'exception');
  equal(probe(()=>({...gl,isContextLost:()=>true})),'lost');
  let checks=0;
  equal(probe(()=>({...gl,isContextLost:()=>++checks>1})),'lost');
  equal(probe(()=>({...gl,getParameter(){throw Error('private');}})),'unreadable');
  deepEqual(log,['Error: blocked','Error: private']);
  equal(calls,5);
});

test('preserve the browser’s creation failure on the independent control only',()=>{
  const log=[],canvas=new EventTarget();
  const statusMessage='GL_RENDERER = Disabled, Sandboxed = yes, ErrorMessage = BindToCurrentSequence failed';
  const emit=()=>canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'),{statusMessage}));
  canvas.getContext=()=>{emit();return null;};
  equal(standardWebGL(canvas,s=>log.push(s)),'disabled');
  emit();
  deepEqual(log,[statusMessage]);
  canvas.getContext=()=>null;
  equal(standardWebGL(canvas),'absent');
});
