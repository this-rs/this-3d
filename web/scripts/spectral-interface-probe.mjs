import fs from 'node:fs'; import http from 'node:http'; import {createHash} from 'node:crypto'; import {chromium} from 'playwright-core'; import {engines} from './support/engines.mjs'; import {compareRustOracle} from './support/spectral-oracle.mjs';
const dir=new URL('../',import.meta.url), read=p=>fs.readFileSync(new URL(p,dir));
const report=process.argv[2];if(!report)throw Error('spectral-interface-probe.mjs OUTPUT_FOLDER');fs.mkdirSync(report,{recursive:true});
const shader=read('../crates/clusters/gpu/spectral_interface_probe.wgsl').toString(), fixture=JSON.parse(read('test/fixtures/spectral-interface-probe.json'));
const sha=x=>createHash('sha256').update(x).digest('hex');
if(sha(read('test/fixtures/spectral-interface-probe.json'))!=='d310b1807be86f2c9fbd514313c5097d6cd879e52a70cbfc766cb93ad42121b8'||sha(read('test/fixtures/spectral-interface-cpu-oracle.json'))!=='036637cd4cc21a0143b60b30481b9e7d4683b0550acdb37b57d5728ed305642f')throw Error('fixture provenance mismatch');
const cpuOracle=JSON.parse(read('test/fixtures/spectral-interface-cpu-oracle.json'));
const cpuReference=compareRustOracle(fixture,cpuOracle,null,1e-11);
const server=http.createServer((q,s)=>s.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><title>Spectral optical GPU probe</title>'));
let browser, timer;
try{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 timer=setTimeout(()=>{browser?.close().catch(()=>{});server.close();process.exitCode=124},25000);
 browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,args:['--enable-unsafe-webgpu',...(process.platform==='darwin'?['--use-angle=metal']:[])],timeout:10000});
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
 const got=await page.evaluate(async({shader,fixture})=>{
  const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
  if(!adapter)throw Error('Missing adapter');
  const i=adapter.info, adapterInfo={vendor:i.vendor,architecture:i.architecture,device:i.device,description:i.description,isFallbackAdapter:i.isFallbackAdapter};
  if(i.isFallbackAdapter!==false||!Object.values(adapterInfo).some(v=>typeof v==='string'&&v)||/swiftshader|llvmpipe|software|basic render|lavapipe|cpu/i.test(JSON.stringify(adapterInfo)))throw Error('Not attested hardware: '+JSON.stringify(adapterInfo));
  const device=await adapter.requestDevice(),errors=[];device.addEventListener('uncapturederror',e=>errors.push(String(e.error.message)));
  const input=new Float32Array(fixture.samples.flat()), grouped=new Uint32Array(fixture.groups.flatMap(g=>[g.first,g.count,0,0]));
  const inputBuf=device.createBuffer({size:input.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const groupBuf=device.createBuffer({size:grouped.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const out=device.createBuffer({size:fixture.samples.length*96,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const sum=device.createBuffer({size:fixture.groups.length*32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const read=device.createBuffer({size:out.size+sum.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(inputBuf,0,input); device.queue.writeBuffer(groupBuf,0,grouped);
  const module=device.createShaderModule({code:shader});const compilation=await module.getCompilationInfo();const messages=compilation.messages.map(({type,message,lineNum,linePos})=>({type,message,lineNum,linePos}));
  if(messages.some(m=>m.type==='error'))return {adapterInfo,messages,status:'shader-error'};
  const a=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'spectral_evaluate'}});
  const b=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'spectral_integrate'}});
  const bind=(pipeline,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
  const start=performance.now();const e=device.createCommandEncoder();
  {let pass=e.beginComputePass();pass.setPipeline(a);pass.setBindGroup(0,bind(a,[[0,inputBuf],[1,out]]));pass.dispatchWorkgroups(Math.ceil(fixture.samples.length/64));pass.end();}
  {let pass=e.beginComputePass();pass.setPipeline(b);pass.setBindGroup(0,bind(b,[[1,out],[2,groupBuf],[3,sum]]));pass.dispatchWorkgroups(fixture.groups.length);pass.end();}
  e.copyBufferToBuffer(out,0,read,0,out.size);e.copyBufferToBuffer(sum,0,read,out.size,sum.size);
  device.queue.submit([e.finish()]);await read.mapAsync(GPUMapMode.READ);const result=Array.from(new Float32Array(read.getMappedRange()).slice());const elapsed=performance.now()-start;
  read.unmap();for(let x of [inputBuf,groupBuf,out,sum,read])x.destroy();device.destroy();
  return {status:'executed',adapterInfo,messages,errors,result,elapsedMs:elapsed,scope:'host submit+GPU readback, not timestamp-query'};
 },{shader,fixture});
 fs.writeFileSync(report+'/gpu-raw.json',JSON.stringify(got,null,2));
 if(got.status!=='executed'||got.errors.length)throw Error(JSON.stringify(got).slice(0,2000));
 const expected=[...fixture.expected.flat(),...fixture.sums.flat()];let max=0,relative=0,worst=null;
 if(got.result.length!==expected.length)throw Error('readback length mismatch');
 for(let i=0;i<expected.length;i++){const a=got.result[i],b=expected[i],d=Math.abs(a-b);if(!Number.isFinite(a)||!Number.isFinite(b))throw Error('nonfinite '+i);if(d>max){max=d;worst={i,a,b}}relative=Math.max(relative,d/Math.max(1e-8,Math.abs(b)));if(d>3e-5+2e-5*Math.abs(b))throw Error('parity failure '+JSON.stringify({i,a,b,d}));}
 let maxEnergy=0;for(let i=0;i<fixture.samples.length;i++){let p=got.result.slice(i*24,i*24+4);let expectedStatus=fixture.expected[i][7],actualStatus=got.result[i*24+7];if(actualStatus!==expectedStatus)throw Error('status mismatch '+i);if(expectedStatus)maxEnergy=Math.max(maxEnergy,Math.abs(p.reduce((a,b)=>a+b,0)-1));}
 if(maxEnergy>1e-6)throw Error('spectral energy residual '+maxEnergy);
 const directRustOracle=compareRustOracle(fixture,cpuOracle,got.result);
 const receipt={status:'pass',cpuReference,directRustOracle,scope:fixture.provenance.scope,shaderSHA256:sha(shader),fixtureSHA256:sha(read('test/fixtures/spectral-interface-probe.json')),oracleSHA256:sha(read('test/fixtures/spectral-interface-cpu-oracle.json')),adapter:got.adapterInfo,samples:fixture.samples.length,groups:fixture.groups.length,scalars:expected.length,maxAbsolute:max,maxRelative:relative,worst,maxEnergyResidual:maxEnergy,elapsedMs:got.elapsedMs,timingScope:got.scope,source:fixture.provenance};
 fs.writeFileSync(report+'/gpu-receipt.json',JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt,null,2));
}finally{clearTimeout(timer);await browser?.close();server.close();}
