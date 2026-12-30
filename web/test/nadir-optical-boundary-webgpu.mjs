// Actual WebGPU compute canary; no scene rendering, no opaque material change.
// Run on a real WebGPU adapter to qualify the same source helper + canary that
// the Naga/Rust qualification links. No fallback is accepted by default.
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createHash} from 'node:crypto';
const [sourceFile,receiptFile,resultFile]=process.argv.slice(2);assert.ok(resultFile,'source.json optical-witness.json output.json');
const root=path.resolve(import.meta.dirname,'../..'),source=JSON.parse(await fs.readFile(sourceFile)),receipt=JSON.parse(await fs.readFile(receiptFile));
assert.equal(receipt.opticalAdmission,false);assert.equal(receipt.acceptedCandidatePaths,3);
const helper=await fs.readFile(path.join(root,'crates/clusters/gpu/optical_boundary_v1.wgsl'),'utf8'),canary=await fs.readFile(path.join(root,'experimental/native-optical-boundary-qualification/canary.wgsl'),'utf8');const code=helper+'\n'+canary;
const cases=[];const bytes=new Uint8Array((receipt.actualRays.length+5)*128),v=new DataView(bytes.buffer);
const setf=(at,values)=>values.forEach((x,i)=>v.setFloat32(at+4*i,x,true));const setu=(at,values)=>values.forEach((x,i)=>v.setUint32(at+4*i,x,true));
const pack=({id=1,region=17,terminal=17,kind,incident=[0,0,0],normal=[0,1,0],entry=[0,0,0],end=[0,0,0],expected,label})=>{
  const at=cases.length*128;setu(at,[id,region,0,0]);setf(at+16,[1,receipt.ior,0,0]);setf(at+32,[...receipt.absorptionPerM,0]);setf(at+48,[...incident,0]);setf(at+64,[...normal,0]);setf(at+80,[...entry,0]);setf(at+96,[...end,0]);setu(at+112,[terminal,kind,0,0]);cases.push({label,expected});
};
const actual=[];for(const ray of receipt.actualRays){if(ray.status==='source-refracted-bed-candidate'){const input={incident:ray.entryPointM.map((x,k)=>(x-source.views[0].eye[k])/ray.waterPrimaryM),normal:ray.normal,entry:ray.entryPointM,end:ray.bedPointM,kind:1,expected:ray,label:`actual-${ray.pixel.join('-')}`};actual.push(input);pack(input)}else pack({kind:0,expected:null,label:`unknown-${ray.pixel.join('-')}`});}
const a=actual[0];pack({...a,label:'wrong-region',terminal:22,expected:null});pack({...a,label:'no-material-id',id:0,expected:null});pack({...a,label:'off-ray-end',end:[a.end[0]+1,a.end[1],a.end[2]],expected:null});pack({...a,label:'other-interface-not-bed',kind:2,expected:null});pack({label:'total-internal-reflection-no-bed',incident:[0.8,0.6,0],normal:[0,1,0],kind:1,expected:null});
const server=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><meta charset=utf-8><title>Optical boundary canary</title>');});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});let browser;
try {
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BIN,args:['--enable-unsafe-webgpu','--disable-dev-shm-usage']});
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const result=await page.evaluate(async({code,raw,count,allowSoftware})=>{
  if(!navigator.gpu)throw Error('WebGPU unavailable');const adapter=await navigator.gpu.requestAdapter();if(!adapter)throw Error('adapter unavailable');const info=adapter.info||{};const ident={vendor:info.vendor,architecture:info.architecture,device:info.device,description:info.description,isFallbackAdapter:info.isFallbackAdapter};
  if(!allowSoftware&&(info.isFallbackAdapter===true||!(info.vendor||info.description)||/swiftshader|llvmpipe|software/i.test(`${info.vendor} ${info.architecture} ${info.description}`)))throw Error('software WebGPU refused');
  const device=await adapter.requestDevice();device.pushErrorScope('validation');const mod=device.createShaderModule({code});const compilation=await mod.getCompilationInfo();if(compilation.messages.some(m=>m.type==='error'))throw Error(JSON.stringify(compilation.messages));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module:mod,entryPoint:'optical_canary'}});const input=device.createBuffer({size:raw.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});device.queue.writeBuffer(input,0,new Uint8Array(raw));const output=device.createBuffer({size:48*count,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});const read=device.createBuffer({size:48*count,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}]});const encoder=device.createCommandEncoder();const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(count);pass.end();encoder.copyBufferToBuffer(output,0,read,0,48*count);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);const result=new DataView(read.getMappedRange());const rows=Array.from({length:count},(_,i)=>{const a=i*48,trip=k=>[0,1,2].map(j=>result.getFloat32(a+k+4*j,true));return {status:result.getUint32(a,true),chordM:result.getFloat32(a+4,true),reflected:result.getFloat32(a+8,true),reachesBed:trip(16),absorbed:trip(32)}});const error=await device.popErrorScope();if(error)throw Error(error.message);read.unmap();read.destroy();input.destroy();output.destroy();device.destroy();return {adapter:ident,rows};
 },{code,raw:Array.from(bytes),count:cases.length,allowSoftware:process.env.ALLOW_SOFTWARE==='1'});
 assert.equal(result.rows.length,cases.length);let max=[0,0,0,0],pass=0,refused=0;
 for(let i=0;i<cases.length;i++){const {label,expected}=cases[i],r=result.rows[i];if(!expected){assert.equal(r.status,0,label);refused++;continue;}assert.equal(r.status,1,label);pass++;max[0]=Math.max(max[0],Math.abs(r.chordM-expected.chordM));max[1]=Math.max(max[1],Math.abs(r.reflected-expected.reflected));for(let k=0;k<3;k++){max[2]=Math.max(max[2],Math.abs(r.reachesBed[k]-expected.reachesBed[k]),Math.abs(r.absorbed[k]-expected.absorbed[k]));max[3]=Math.max(max[3],Math.abs(r.reflected+r.reachesBed[k]+r.absorbed[k]-1));}}
 assert.equal(pass,3);assert.equal(refused,9);assert.ok(max[0]<2e-5&&max[1]<2e-6&&max[2]<3e-6&&max[3]<3e-6,JSON.stringify(max));const out={adapter:result.adapter,shaderSha256:createHash('sha256').update(code).digest('hex'),validActualPaths:pass,refusedUnknownOrMutantPaths:refused,maxChordErrorM:max[0],maxFresnelError:max[1],maxPowerError:max[2],maxEnergyError:max[3],cases:cases.map((c,i)=>({label:c.label,result:result.rows[i]})),gpuDispatch:true,opticalAdmission:false};await fs.writeFile(resultFile,JSON.stringify(out,null,2));console.log(JSON.stringify(out));
} finally {await browser?.close();server.close()}
