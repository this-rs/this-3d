import fs from 'node:fs'; import http from 'node:http'; import {createHash} from 'node:crypto'; import {chromium} from 'playwright-core'; import {engines} from './support/engines.mjs';
const dir=new URL('../',import.meta.url), read=p=>fs.readFileSync(new URL(p,dir));const report=process.argv[2];if(!report)throw Error('spectral-scene-probe.mjs OUTPUT_FOLDER [--bench-only]');fs.mkdirSync(report,{recursive:true});const save=(p,v)=>fs.writeFileSync(report+'/'+p,JSON.stringify(v,null,2));
const shader1=read('../crates/clusters/gpu/spectral_interface_probe.wgsl').toString(),shader2=read('../crates/clusters/gpu/spectral_scene_probe.wgsl').toString();
const benchOnly=process.argv.includes('--bench-only');
const scene=benchOnly?null:JSON.parse(read('test/fixtures/spectral-analytic-scene-packed.json')), fixture=JSON.parse(read('test/fixtures/spectral-interface-probe.json'));
const sha=x=>createHash('sha256').update(x).digest('hex');
if(scene&&(sha(read('test/fixtures/spectral-analytic-scene-packed.json'))!=='be6acf5fef036c50e42ab60be35109b77a175abe8a2060898d3d59e7624edfc5'||sha(read('test/fixtures/spectral-analytic-scene-cpu.json'))!==scene.cpuSHA256||sha(read('test/fixtures/spectral-analytic-scene.json'))!==scene.sourceSHA256))throw Error('unadmitted scene fixture');
const groupNames=['glass-enter-0','glass-enter-30','glass-enter-60','glass-exit-30','glass-exit-50-TIR','matched-index','Al-polished-0','Al-polished-30','Al-polished-60','Al-rough-alpha-.25'];
const one={samples:[],groups:[],expected:[],sums:[]};
for(const name of groupNames){let g=fixture.groups.find(x=>x.name===name);if(!g)throw Error('missing benchmark case');one.groups.push({name,first:one.samples.length,count:g.count});one.samples.push(...fixture.samples.slice(g.first,g.first+g.count));one.expected.push(...fixture.expected.slice(g.first,g.first+g.count));one.sums.push(fixture.sums[fixture.groups.indexOf(g)]);}
if(one.samples.length!==210)throw Error('benchmark cases');
import {compareScene} from './support/spectral-scene-oracle.mjs';
const server=http.createServer((q,s)=>s.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><title>Spectral analytic scene GPU</title>'));
let browser,timer;
try{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 timer=setTimeout(()=>{browser?.close().catch(()=>{});server.close();process.exitCode=124},45000);
 browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,args:['--enable-unsafe-webgpu',...(process.platform==='darwin'?['--use-angle=metal']:[])],timeout:10000});
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
 const got=await page.evaluate(async({shader1,shader2,scene,one})=>{
  const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
  if(!adapter)throw Error('Missing adapter');
  const i=adapter.info, adapterInfo={vendor:i.vendor,architecture:i.architecture,device:i.device,description:i.description,isFallbackAdapter:i.isFallbackAdapter};
  if(i.isFallbackAdapter!==false||!Object.values(adapterInfo).some(v=>typeof v==='string'&&v)||/swiftshader|llvmpipe|software|basic render|lavapipe|cpu/i.test(JSON.stringify(adapterInfo)))throw Error('Not attested hardware: '+JSON.stringify(adapterInfo));
  const timestamps=adapter.features.has('timestamp-query');
  const device=await adapter.requestDevice({requiredFeatures:timestamps?['timestamp-query']:[]}),errors=[];device.addEventListener('uncapturederror',e=>errors.push(String(e.error.message)));
  const make=(size,usage)=>device.createBuffer({size,usage});
  const resource=input=>{let b=make(input.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);device.queue.writeBuffer(b,0,input);return b;};
  const output=size=>make(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
  const read=size=>make(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const bind=(pipeline,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
  const compileStart=performance.now(),iface=device.createShaderModule({code:shader1}),sceneModule=device.createShaderModule({code:shader1+'\n'+shader2});
  const ci=await iface.getCompilationInfo(),cs=await sceneModule.getCompilationInfo();
  const messages=[...ci.messages,...cs.messages].map(({type,message,lineNum,linePos})=>({type,message,lineNum,linePos}));
  if(ci.messages.some(m=>m.type==='error'))return {status:'shader-error',adapterInfo,messages};
  const pipe=(module,entryPoint)=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});
  const [evaluate,integrate]=await Promise.all(['spectral_evaluate','spectral_integrate'].map(name=>pipe(iface,name)));
  let trace,reduce,sceneStatus=scene?'shader-error':'not-requested';
  if(scene&&!cs.messages.some(m=>m.type==='error')){
    try{[trace,reduce]=await Promise.all(['spectral_trace_scene','spectral_scene_xyz'].map(name=>pipe(sceneModule,name)));sceneStatus='compiled';}
    catch(e){messages.push({type:'error',message:String(e)});}
  }
  const compileMs=performance.now()-compileStart;
  // Actual geometry and per-band transport. CPU exporter rows are uploaded
  // intact. Camera words mix integers and f32 in the same fixed struct.
  let result=[],sceneMs=null,records=0;
  if(sceneStatus==='compiled'){
  const objectBuf=resource(new Float32Array(scene.objects.flatMap(x=>x.record)));
  const bands=resource(new Float32Array(scene.bands.flat()));
  const camera=new ArrayBuffer(96),f=new Float32Array(camera),u=new Uint32Array(camera);
  f.set(scene.camera.eye,0);f.set(scene.camera.forward,4);f.set(scene.camera.right,8);f.set(scene.camera.up,12);
  u.set([scene.width,scene.height,16,scene.bands.length],16);f.set([scene.camera.tan,scene.camera.near,scene.camera.far,scene.epsilon],20);
  const cameraBuf=resource(new Uint8Array(camera)),n=scene.width*scene.height;records=n*scene.bands.length;const traceOut=output(records*32),pixels=output(n*32),copy=read(traceOut.size+pixels.size);
  const sceneT=performance.now(),e=device.createCommandEncoder();
  {let a=e.beginComputePass();a.setPipeline(trace);a.setBindGroup(0,bind(trace,[[4,objectBuf],[5,bands],[6,cameraBuf],[7,traceOut]]));a.dispatchWorkgroups(Math.ceil(records/32));a.end();}
  {let a=e.beginComputePass();a.setPipeline(reduce);a.setBindGroup(0,bind(reduce,[[6,cameraBuf],[7,traceOut],[8,pixels]]));a.dispatchWorkgroups(Math.ceil(n/32));a.end();}
  e.copyBufferToBuffer(traceOut,0,copy,0,traceOut.size);e.copyBufferToBuffer(pixels,0,copy,traceOut.size,pixels.size);
  device.queue.submit([e.finish()]);await copy.mapAsync(GPUMapMode.READ);result=Array.from(new Float32Array(copy.getMappedRange()).slice());sceneMs=performance.now()-sceneT;sceneStatus='executed';copy.unmap();
  for(let b of [objectBuf,bands,cameraBuf,traceOut,pixels,copy])b.destroy();
  }
  // Equal-work local spectral batch timings: same common CPU 210 records.
  // Transfer setup, repeated dispatch/readback, and optional GPU ticks separate.
  const benchmarks=[];
  for(const size of [1,32,256]){
   const rows=[],groups=[],expected=[];
   for(let z=0;z<size;z++){const offset=rows.length;rows.push(...one.samples);groups.push(...one.groups.map(g=>[offset+g.first,g.count,0,0]));expected.push(...one.expected);}
   const input=new Float32Array(rows.flat()),grouped=new Uint32Array(groups.flat());
   const uploadStart=performance.now(),inputBuf=resource(input),groupBuf=resource(grouped),out=output(rows.length*96),sum=output(groups.length*32);
   await device.queue.onSubmittedWorkDone();const uploadMs=performance.now()-uploadStart;
   const a=bind(evaluate,[[0,inputBuf],[1,out]]),b=bind(integrate,[[1,out],[2,groupBuf],[3,sum]]);
   const queries=timestamps?device.createQuerySet({type:'timestamp',count:4}):null;
   const ticks=queries?make(32,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC):null;
   const resultCopy=read(out.size+sum.size+(queries?32:0)),runs=[],gpuNs=[];
   let max=0,energy=0;
   for(let rep=0;rep<6;rep++){
    const start=performance.now(),cmd=device.createCommandEncoder();
    {let p=cmd.beginComputePass(queries?{timestampWrites:{querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}}:{});p.setPipeline(evaluate);p.setBindGroup(0,a);p.dispatchWorkgroups(Math.ceil(rows.length/64));p.end();}
    {let p=cmd.beginComputePass(queries?{timestampWrites:{querySet:queries,beginningOfPassWriteIndex:2,endOfPassWriteIndex:3}}:{});p.setPipeline(integrate);p.setBindGroup(0,b);p.dispatchWorkgroups(groups.length);p.end();}
    cmd.copyBufferToBuffer(out,0,resultCopy,0,out.size);cmd.copyBufferToBuffer(sum,0,resultCopy,out.size,sum.size);
    if(queries){cmd.resolveQuerySet(queries,0,4,ticks,0);cmd.copyBufferToBuffer(ticks,0,resultCopy,out.size+sum.size,32);}
    device.queue.submit([cmd.finish()]);await resultCopy.mapAsync(GPUMapMode.READ);const elapsed=performance.now()-start;
    const mapped=resultCopy.getMappedRange(),actual=new Float32Array(mapped,0,(out.size+sum.size)/4);
    if(rep>=2){runs.push(elapsed);if(queries){let q=new BigUint64Array(mapped,out.size+sum.size,4);gpuNs.push(Number(q[1]-q[0]+q[3]-q[2]));}}
    for(let k=0;k<rows.length;k++){
     for(let j=0;j<24;j++){const v=actual[k*24+j],want=expected[k][j];if(!Number.isFinite(v)||Math.abs(v-want)>3e-5+2e-5*Math.abs(want))throw Error('bench parity '+size+','+k+','+j);max=Math.max(max,Math.abs(v-want));}
     energy=Math.max(energy,Math.abs(actual[k*24]+actual[k*24+1]+actual[k*24+2]+actual[k*24+3]-1));
    }
    for(let k=0;k<groups.length;k++)for(let j=0;j<8;j++){const v=actual[rows.length*24+k*8+j],want=one.sums[k%one.sums.length][j];if(!Number.isFinite(v)||Math.abs(v-want)>3e-5+2e-5*Math.abs(want))throw Error('bench XYZ parity');max=Math.max(max,Math.abs(v-want));}
    resultCopy.unmap();
   }
   for(let b of [inputBuf,groupBuf,out,sum,resultCopy,ticks])b?.destroy();queries?.destroy();
   benchmarks.push({batch:size,records:rows.length,groups:groups.length,uploadAndAllocationMs:uploadMs,hostDispatchReadbackMs:runs,gpuComputeTimestampNs:gpuNs,maxDelta:max,maxEnergyResidual:energy,warmups:2,measured:4});
  }
  device.destroy();
  return {status:'executed',sceneStatus,adapterInfo,messages,errors,timestamps,compileMs,sceneMs,sceneRecords:records,result,benchmarks};
 },{shader1,shader2,scene,one});
 save(benchOnly?'benchmark-gpu-raw.json':'scene-gpu-raw.json',got);
 if(got.status!=='executed'||got.errors.length)throw Error(JSON.stringify({...got,result:undefined}).slice(0,4000));
 if(scene){if(got.sceneStatus!=='executed')throw Error('scene shader not executed');const cpu=JSON.parse(read('test/fixtures/spectral-analytic-scene-cpu.json'));const check=compareScene(got,cpu,scene);save('scene-parity.json',check);if(!check.passed)throw Error('scene parity failed');}
 console.log(JSON.stringify({sceneStatus:got.sceneStatus,messages:got.messages,adapter:got.adapterInfo,timestamps:got.timestamps,compileMs:got.compileMs,sceneMs:got.sceneMs,sceneRecords:got.sceneRecords,benchmarks:got.benchmarks,shader1:sha(shader1),shader2:sha(shader2),sceneFixture:scene?sha(read('test/fixtures/spectral-analytic-scene-packed.json')):null},null,2));
}finally{clearTimeout(timer);await browser?.close();server.close();}
