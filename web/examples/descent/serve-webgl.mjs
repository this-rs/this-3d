import {sceneStart} from './scene-start.js';
// Local, private preview only. Example: node examples/descent/serve-webgl.mjs
import {createServer} from 'node:http';
import {htmlResponse} from './html-response.mjs';
export {htmlResponse};
import {createSessions} from './relay-sessions.mjs';
import {fileURLToPath} from 'node:url';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent,inlineScans} from './offline.mjs';

const between=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
export function validFrame(s){
  if(!s||typeof s.id!=='string'||!/^([a-f0-9]{32})$/.test(s.id)||
    !Number.isSafeInteger(s.generation)||!Number.isInteger(s.w)||!Number.isInteger(s.h)||
    Math.min(s.w,s.h)<1||Math.max(s.w,s.h)>1920||Math.min(s.w,s.h)>1080||
    !between(s.progress,0,1)||!between(s.lat,-90,90)||!between(s.lon,-180,180)||
    !between(s.yaw,-1e5,1e5)||!between(s.pitch,-1.58,1.58)||!between(s.time,0,1e8)||
    !between(s.weatherTime,0,1e10)||typeof s.swim!=='boolean'||typeof s.third!=='boolean'||
    !Array.isArray(s.orbit)||s.orbit.length!==4||!s.orbit.every(Number.isFinite)||
    Math.abs(Math.hypot(...s.orbit)-1)>1e-5||!Array.isArray(s.steps)||s.steps.length>80)return false;
  if(s.fitness!==undefined&&!between(s.fitness,0,1)||s.power!==undefined&&!between(s.power,0,1))return false;
  if(s.look!==undefined&&typeof s.look!=='boolean')return false;
  if(s.scene!==undefined&&(typeof s.scene!=='string'||s.scene.length>100||!sceneStart(s.scene)))return false;
  if(s.resume!==undefined&&(!Array.isArray(s.resume)||s.resume.length!==3||
    !s.resume.every(n=>between(n,-1e5,1e5))))return false;
  let duration=0;
  for(const a of s.steps){
    if(!Array.isArray(a)||!(a.length===6||a.length===7&&typeof a[6]==='boolean')||!between(a[0],-1,1)||!between(a[1],-1,1)||
      typeof a[2]!=='boolean'||!between(a[3],.000001,3)||!between(a[4],-1e5,1e5)||
      !between(a[5],-1,1))return false;
    duration+=a[3];
  }
  return duration<=3.001;
}

// Mesa on a private X display is an opt-in CPU backend for headless
// hosts. Probe in an empty offline page before accepting any commands.
// Only the offscreen Chromium process ever receives these options.
async function launchRenderer(gpu,mesa){
  const launch=(args,env=process.env)=>chromium.launch({
    executablePath:engines().blink?.browser,headless:true,env,
    args:['--disable-dev-shm-usage',...args],
  });
  if(gpu)return launch(['--enable-gpu']);
  if(mesa&&process.platform==='linux'&&process.env.DISPLAY){
    let instance;
    try{
      instance=await launch(['--use-gl=angle','--use-angle=gl','--enable-gpu','--ignore-gpu-blocklist'],
        {...process.env,LIBGL_ALWAYS_SOFTWARE:'1'});
      const probe=await instance.newPage({offline:true});
      const ok=await probe.evaluate(()=>{
        const gl=document.createElement('canvas').getContext('webgl2',{alpha:false,antialias:true,stencil:true});
        const info=gl?.getExtension('WEBGL_debug_renderer_info');
        return !!info&&/llvmpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))&&
          gl.getParameter(gl.SAMPLES)>=4&&gl.getParameter(gl.STENCIL_BITS)>0&&
          !!gl.getExtension('EXT_color_buffer_float');
      });
      await probe.close();
      if(ok)return instance;
      throw new Error('llvmpipe with HDR, stencil and MSAA 4x unavailable');
    }catch(error){
      await instance?.close().catch(()=>{});
      console.warn('Nadir reverting to SwiftShader:',error.message);
    }
  }
  return launch(['--use-angle=swiftshader','--enable-unsafe-swiftshader']);
}

export function createRelay({gpu=false,mesa=false}={}){
  let browser,bundle;
  const sessions=createSessions(open,{prepare:page=>page.addScriptTag({content:bundle})});
  async function open(){
    bundle??=buildSync({entryPoints:[fileURLToPath(new URL('relay-engine.js',import.meta.url))],
      define:inlineScans(),platform:'browser',format:'iife',target:'es2022',write:false,
      bundle:true,minify:true}).outputFiles[0].text;
    browser??=launchRenderer(gpu,mesa)
      .then(instance=>{
        instance.once('disconnected',()=>{browser=undefined;sessions.close();});
        return instance;
      },error=>{browser=undefined;throw error;});
    return (await browser).newPage({offline:true});
  }
  async function frame(req,res){
    const finish=code=>{
      if(code===429||code===503)res.setHeader('Retry-After','1');
      res.writeHead(code,{'Cache-Control':'no-store'});res.end();
    };
    if(req.method!=='POST')return finish(405);
    if((req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')||
       req.headers['content-type']!=='application/json')return finish(403);
    let s,body='';
    try{
      for await(const chunk of req){
        body+=chunk;
        if(body.length>16384)return finish(413);
      }
      s=JSON.parse(body);
    }catch{return finish(400);}
    if((s?.release===true||s?.keep===true)&&typeof s.id==='string'&&/^[a-f0-9]{32}$/.test(s.id)){
      // Old clients may still send heartbeats. Accept without extending
      // the lease, otherwise background views never release their slots.
      if(s.release===true)sessions.release(s.id);
      return finish(204);
    }
    if(!validFrame(s))return finish(400);
    try{
      const {status,meta,png}=await sessions.render(s);
      if(status!==200)return finish(status);
      res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, no-store',
        'X-Nadir':JSON.stringify(meta),'Cross-Origin-Resource-Policy':'same-origin'});
      res.end(Buffer.from(png,'base64'));
    }catch(error){
      console.error('Nadir offscreen:',error.message);
      finish(502);
    }
  }
  // A private demo host can compile the first view before its first
  // visitor. A primed page is claimed once. Never share a viewer's page.
  frame.prime=()=>sessions.prime(page=>page.evaluate(()=>globalThis.renderNadir({
    generation:-1,w:96,h:54,lat:0,lon:0,orbit:[0,0,0,1],
    progress:0,yaw:0,pitch:0,third:false,swim:false,time:0,weatherTime:0,steps:[],
  })))?.catch(error=>{console.warn('Nadir warmup:',error.message);});
  frame.close=async()=>{
    sessions.close();
    await (await browser)?.close();
  };
  return frame;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const relay=createRelay({gpu:process.argv.includes('--gpu'),mesa:process.argv.includes('--mesa')});
  const html=htmlResponse(buildDescent(undefined,{webgl:true}));
  createServer((req,res)=>{
    const path=req.url.split('?',1)[0];
    if(path==='/nadir-frame')return relay(req,res);
    if(['GET','HEAD'].includes(req.method)&&(path==='/'||path==='/nadir-webgl.html'))return html(req,res);
    res.writeHead(404);res.end();
  }).listen(Number(process.env.PORT??3000),'127.0.0.1',()=>{relay.prime();});
}
