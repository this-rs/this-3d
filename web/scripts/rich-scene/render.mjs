// Independent CI harness. No custom shaders, no other renderer.
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdirSync,statSync,createReadStream} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {validateFrame,verifyCheckout,verifyIdentity,verifyAdmissionReceipt} from './evidence.mjs';
const [repoArg,expectedSHA,sceneArg,preparedArg,outArg,...args]=process.argv.slice(2);
if (!repoArg||!expectedSHA||!sceneArg||!preparedArg||!outArg) throw Error('node render.mjs REPO EXPECTED_SHA SCENE(1|2) PREPARED OUT (--admission | --gpu [--without-bounce [--without-shadow]])');
const repo=resolve(repoArg),root=dirname(fileURLToPath(import.meta.url)),prepared=resolve(preparedArg),out=resolve(outArg);
const manifest=JSON.parse(readFileSync(join(root,'manifest.json'))),scene=manifest.scenes[Number(sceneArg)-1];
if (!scene) throw Error('Unknown scene');
const sha=x=>createHash('sha256').update(x).digest('hex');
const identity=verifyCheckout(repo,expectedSHA);
verifyIdentity(JSON.parse(readFileSync(join(dirname(prepared),'checkout.json'))),identity);
if (JSON.stringify(JSON.parse(readFileSync(join(prepared,'prepared.json'))))!==JSON.stringify(manifest))throw Error('Unqualified prepared manifest');
if (sha(readFileSync(join(prepared,scene.file)))!==scene.sha256) throw Error('Source GLB changed');
const admission=args.includes('--admission'),gpu=args.includes('--gpu'),noShadow=args.includes('--without-shadow');
if(admission===gpu||admission&&(args.includes('--without-bounce')||noShadow)||noShadow&&!args.includes('--without-bounce'))throw Error('Select admission or GPU; shadow control requires --without-bounce');
const bounced=gpu&&!args.includes('--without-bounce'), mode=admission?'admission':bounced?'bounced':noShadow?'unshadowed':'direct';
mkdirSync(out,{recursive:true});
const stem=scene.file.replace('.glb','');
const cookerBytes=readFileSync(join(out,stem+'.cook.json')),cooker=JSON.parse(cookerBytes),cookerHash=sha(cookerBytes);
if (cooker.seenFromTheirFrontOnly!==0||cooker.matters.some(m=>m.leftOut?.length)||cooker.pictures?.many!==2||cooker.matters.length!==2) throw Error('Unqualified cooker manifest: '+JSON.stringify(cooker));
if (cooker.triangles!==scene.totalTriangles) throw Error('Triangle count changed: '+cooker.triangles);
const {openEngine}=await import(pathToFileURL(join(repo,'web/scripts/support/engines.mjs')).href);
const files={'/scene.clus':join(out,stem+'.clus'),'/scene.pics':join(out,stem+'.pics')};
const cookedHashes=Object.fromEntries(Object.entries(files).map(([k,v])=>[k,sha(readFileSync(v))]));
if(gpu)verifyAdmissionReceipt(JSON.parse(readFileSync(join(out,'admission.receipt.json'))),identity,scene,cookedHashes,cookerHash);
const server=createServer((req,res)=>{
 let path=new URL(req.url,'http://127.0.0.1').pathname;
 if(path==='/') return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><meta charset="utf-8"><title>This-3D scene witness</title>');
 let f=files[path];
 if(!f && /^\/src\/[\w.-]+\.js$/.test(path)) f=join(repo,'web',path);
 if(!f) return res.writeHead(404).end();
 try {res.writeHead(200,{'Content-Type':path.endsWith('.js')?'text/javascript':'application/octet-stream','Content-Length':statSync(f).size});createReadStream(f).pipe(res);}
 catch(e){res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
let browser,receipt,success=false;
const width=admission?480:1600,height=admission?480:900;
try {
 browser=await openEngine('blink',{headless:!gpu,gpu,width,height,args:gpu?[]:['--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader','--enable-unsafe-swiftshader']});
 await browser.goto('http://127.0.0.1:'+server.address().port+'/');
 const init=await browser.evaluate(async({width,height,matters,bounced,admission,noShadow})=>{
  const {createVirtualGeometry,openPictures,virtualView}=await import('/src/virtual-geometry.js');
  const {frame}=await import('/src/virtual-geometry-program.js');
  if(frame.edition!==1)throw Error('Unsupported identity-oracle frame edition: '+frame.edition);
  const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
  if(!adapter) throw Error('No WebGPU adapter');
  const info=adapter.info,needed=['maxStorageBufferBindingSize','maxBufferSize','maxStorageBuffersPerShaderStage'];
  const device=await adapter.requestDevice({requiredLimits:Object.fromEntries(needed.map(k=>[k,adapter.limits[k]])),requiredFeatures:['texture-compression-bc'].filter(k=>adapter.features.has(k))});
  const errors=[];device.addEventListener('uncapturederror',e=>errors.push(String(e.error.message)));
  device.lost.then(e=>errors.push('device lost: '+e.message));
  const surfaces=[await(await fetch('/scene.clus')).arrayBuffer()];
  const pictures=await openPictures(new Blob([await(await fetch('/scene.pics')).arrayBuffer()]));
  const drawing=createVirtualGeometry(device,{surfaces,pictures,format:'rgba8unorm',rooms:{near:8192,leaves:392,pages:1024}});
  await drawing.ready();drawing.resize(width,height);
  drawing.make(matters);drawing.stand([{surface:0,rows:[1,0,0,0,0,1,0,0,0,0,1,0]}]);
  const lamps=[{position:[-2.6,2.4,-2.6],color:[1,.8,.55],intensity:25,distance:7,radius:.12,castsShadow:true},{position:[2.5,2.5,2.4],color:[.65,.8,1],intensity:14,distance:7,radius:.1,castsShadow:true}];
  drawing.shine(lamps);
  const sun=[.48,.64,.6],light={sun:[...sun,.00465],sunlight:[2.4,2.2,1.9,0],above:[.5,.62,.85,0],below:[.25,.22,.18,0],behind:[.5,.62,.85,0],steady:true,bounced,shadow:!admission&&!noShadow,whole:true,environment:{sky:{mode:'procedural',sunDirection:sun},toneMapping:'agx'}};
  const screen=device.createTexture({size:[width,height],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
  let copyRow=Math.ceil(width*4/256)*256;
  async function bytesOf(texture,aspect='all'){
   if(texture.width!==width||texture.height!==height) throw Error('Unexpected output resolution: '+texture.width+'×'+texture.height);
   const b=device.createBuffer({size:copyRow*height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
   const e=device.createCommandEncoder();
   e.copyTextureToBuffer({texture,aspect},{buffer:b,bytesPerRow:copyRow},[width,height]);
   device.queue.submit([e.finish()]);await b.mapAsync(GPUMapMode.READ);
   const p=new Uint8Array(b.getMappedRange()),out=new Uint8Array(width*height*4);
   for(let y=0;y<height;y++)out.set(p.subarray(copyRow*y,copyRow*y+width*4),y*width*4);
   b.destroy();let str='';for(let i=0;i<out.length;i+=32768)str+=String.fromCharCode(...out.subarray(i,i+32768));return btoa(str);
  }
  async function drawnOf(counts){
   const buffer=drawing.buffers.drawn, labels=['drawn','drawn, later'];
   let size=0;
   const ranges=labels.map((list,i)=>{
    const first=drawing.first[list],count=counts.visible[i],byteOffset=size;
    if(!Number.isInteger(first)||!Number.isInteger(count)||first<0||count<0||(first+count)*64>buffer.size)throw Error('Invalid active drawn range');
    size+=count*64;
    return {list,first,count,byteOffset};
   });
   if(!size)throw Error('No active drawn records');
   const copy=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}),e=device.createCommandEncoder();
   for(const r of ranges)if(r.count)e.copyBufferToBuffer(buffer,r.first*64,copy,r.byteOffset,r.count*64);
   device.queue.submit([e.finish()]);await copy.mapAsync(GPUMapMode.READ);
   const p=new Uint8Array(copy.getMappedRange());let str='';
   for(let i=0;i<p.length;i+=32768)str+=String.fromCharCode(...p.subarray(i,i+32768));
   copy.destroy();return {drawn:btoa(str),drawnRanges:ranges,drawnCapacityBytes:buffer.size};
  }
  window.sceneWitness={drawing,errors,screen,device,light,virtualView,bytesOf,drawnOf,width,height};
  return {renderer:'@this-rs/3d public virtual-geometry WebGPU',adapter:{vendor:info.vendor,architecture:info.architecture,device:info.device,description:info.description,isFallbackAdapter:info.isFallbackAdapter},userAgent:navigator.userAgent,frameEdition:frame.edition,features:[...device.features],lamps,light,passes:drawing.passes};
 },{width,height,matters:cooker.matters.map(({baseColor,emissive,metallic,roughness,ior,picture})=>({baseColor,emissive,metallic,roughness,ior,picture})),bounced,admission,noShadow});
 if(gpu && (init.adapter.isFallbackAdapter!==false || ![init.adapter.vendor,init.adapter.architecture,init.adapter.device,init.adapter.description].some(Boolean) || /swiftshader|llvmpipe|software|basic render|lavapipe|cpu/i.test(JSON.stringify(init.adapter))))throw Error('Full GPU requested; adapter not attested nonsoftware: '+JSON.stringify(init.adapter));
if(admission && !/swiftshader|llvmpipe|software|basic render|lavapipe|cpu/i.test(JSON.stringify(init.adapter)) && init.adapter.isFallbackAdapter!==true)throw Error('Software admission adapter not attested: '+JSON.stringify(init.adapter));
 receipt={...identity,mode,source:scene,cooker,cookedHashes,cookerHash,browser:browser.version,init,bounced,requestedGpu:gpu,width,height,frames:[],status:'partial'};
 const record=()=>writeFileSync(join(out,mode+'.receipt.json'),JSON.stringify(receipt,null,2)+'\n');
 record();
 for(let k=0;k<scene.camera.length;k++){
  const camera=scene.camera[k];
  // First rendered frame and settled page-availability frame drawn on one continuation.
  for(const phase of ['arrival','settled']){
   const got=await browser.evaluate(async({camera,phase})=>{
    const {drawing,errors,screen,device,light,virtualView,bytesOf,drawnOf,width,height}=window.sceneWitness;
    const time=[],reports=[];let calm=0;
    for(let n=0;n<(phase==='arrival'?1:180);n++){
     const view={...light,...virtualView({...camera,near:.05},width,height)},start=performance.now();
     const e=device.createCommandEncoder();drawing.draw(e,view,screen.createView());device.queue.submit([e.finish()]);
     await device.queue.onSubmittedWorkDone();time.push(performance.now()-start);
     const told=await drawing.tell();reports.push(told);
     if(errors.length||drawing.lost.length||told.short.length) throw Error(JSON.stringify({errors,lost:drawing.lost,short:told.short}));
     if(told.pictures.waiting===0&&told.pictures.lacking===0&&told.shadow.waiting===0) calm++;else calm=0;
     if(calm>=24)break;
    }
    if(phase==='settled'&&calm<24)throw Error('Pages did not settle: '+JSON.stringify(reports.at(-1)));
    // No new draw between color and mask/depth readbacks.
    const rgba=await bytesOf(screen),seen=await bytesOf(drawing.textures.seen),depth=await bytesOf(drawing.textures.depth,'depth-only'),identities=await drawnOf(reports.at(-1));
    await device.queue.onSubmittedWorkDone();if(errors.length||drawing.lost.length)throw Error(JSON.stringify({errors,lost:drawing.lost}));
    return {rgba,seen,depth,...identities,time,reports,calm};
   },{camera,phase});
   const files={};
   for(const [suffix,raw] of [['rgba',got.rgba],['seen.u32',got.seen],['depth.f32',got.depth],['drawn.u32',got.drawn]]){
    const bytes=Buffer.from(raw,'base64');if(bytes.length!==(suffix==='drawn.u32'?got.drawnRanges.reduce((n,r)=>n+64*r.count,0):width*height*4))throw Error('Wrong raw output size');
    const name=[mode,k,phase,suffix].join('.');
    writeFileSync(join(out,name),bytes);files[suffix]={name,bytes:bytes.length,sha256:sha(bytes)};
   }
   const {occupied,badDepth,lit}=validateFrame(width,height,Buffer.from(got.rgba,'base64'),Buffer.from(got.seen,'base64'),Buffer.from(got.depth,'base64'),Buffer.from(got.drawn,'base64'),got.drawnRanges,got.drawnCapacityBytes);
   const sorted=[...got.time].sort((a,b)=>a-b),qt=f=>sorted[Math.min(sorted.length-1,Math.floor(sorted.length*f))];
   receipt.frames.push({k,camera,phase,files,occupied,badDepth,lit,drawnRanges:got.drawnRanges,drawnCapacityBytes:got.drawnCapacityBytes,frames:got.time.length,calm:got.calm,submitAndWaitMs:{p50:qt(.5),p95:qt(.95),all:got.time},telemetry:got.reports});
   record();
  }
 }
 if(bounced&&!receipt.frames.some(f=>f.telemetry.some(t=>t.near>0)))throw Error('Bounced path did not report near geometry');
 receipt.status=admission?'software admission only; 480x480, no shadows or bounced, no quality claim':'full render on attested nonsoftware adapter; native parity, convergence and photorealism not yet assessed';record();success=true;
}finally{await browser?.close();server.close();if(!success)console.error('No qualified run; inspect partial receipt and failure');}
