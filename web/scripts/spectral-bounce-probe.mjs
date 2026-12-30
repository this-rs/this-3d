import fs from 'node:fs';import http from 'node:http';import crypto from 'node:crypto';import {chromium} from 'playwright-core';import {engines} from './support/engines.mjs';
const out=process.argv[2];if(!out)throw Error('spectral-bounce-probe OUTPUT_DIR');fs.mkdirSync(out,{recursive:true});const shaderRoot=new URL('../../crates/clusters/gpu/',import.meta.url);
let parts=['spectral_interface_probe','spectral_scene_probe','spectral_scene_precision','spectral_scene_cached_precision','spectral_scene_material_table'].map(x=>fs.readFileSync(new URL(x+'.wgsl',shaderRoot),'utf8'));parts.push(fs.readFileSync(new URL('tests/spectral_bounce_witness.wgsl',shaderRoot),'utf8'));
let code=parts.join('\n'),server=http.createServer((q,s)=>s.writeHead(200).end('bounded spectral bounce fixture'));
const qmul=([x,y,z,w],[a,b,c,d])=>[w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c];
const quat=y=>qmul([0,Math.sin(y/2),0,Math.cos(y/2)],[Math.sin(Math.PI/4),0,0,Math.cos(Math.PI/4)]);
const plane=(name,p,half,y,law)=>({name,row:[...p,3,half[0],1,half[1],law,...quat(y),0,1,0,0]});
const fixtures=[];
for(let kind of ['shadow','lit','blocked','dark','dark-lit']){
let objects=[plane('lamp',[1,0,.7],[.4,.4],Math.PI,1),plane('receiver',[0,0,.75],[.5,.5],Math.PI/2,5),plane('reflector',[1,0,0],[.5,.5],0,5)];if(kind==='blocked')objects.unshift(plane('blocker',[.25,0,.65],[.3,.6],-Math.PI/2,0));
let bandmat=objects.flatMap(o=>Array.from({length:3},(_,k)=>o.name==='lamp'?[0,0,0,0,1,0,0,0]:o.name==='receiver'?[.7,0,0,0,0,0,0,0]:o.name==='reflector'?[kind.startsWith('dark')?0:[.1,.2,.7][k],0,0,0,0,0,0,0]:Array(8).fill(0)).flat());
fixtures.push({kind,objects,bandmat,owners:['receiver','reflector','lamp'].map(n=>objects.findIndex(o=>o.name===n)),z:kind.endsWith('lit')?.4:1});
}
let browser,t;
try{await new Promise(r=>server.listen(0,'127.0.0.1',r));t=setTimeout(()=>{browser?.close().catch(()=>{});server.close();process.exitCode=124},45000);browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,args:['--enable-unsafe-webgpu',...(process.platform==='darwin'?['--use-angle=metal']:[])],timeout:10000});let page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
let result=await page.evaluate(async({code,fixtures})=>{
let adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});let info=adapter.info,adapterInfo={vendor:info.vendor,architecture:info.architecture,device:info.device,isFallbackAdapter:info.isFallbackAdapter};if(info.isFallbackAdapter!==false)throw Error('nonfallback required');
let device=await adapter.requestDevice(),errors=[];device.addEventListener('uncapturederror',e=>errors.push(String(e.error.message)));
let module=device.createShaderModule({code}),ci=await module.getCompilationInfo();let messages=ci.messages.map(({type,message,lineNum,linePos})=>({type,message,lineNum,linePos}));if(messages.some(m=>m.type==='error'))return {messages,adapterInfo};
let pipe=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'spectral_bounce_witness'}});
const resource=input=>{let b=device.createBuffer({size:input.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});device.queue.writeBuffer(b,0,input);return b;};
let cases=[];
for(let f of fixtures){let begin=performance.now(),flat=f.objects.flatMap(x=>x.row),obj=resource(new Float32Array(flat)),lows=resource(new Float32Array(flat.map(v=>v-Math.fround(v)))),cam=new ArrayBuffer(96),c=new Uint32Array(cam);c[19]=3;let camera=resource(new Uint8Array(cam)),mat=resource(new Float32Array(f.bandmat)),data=new ArrayBuffer(3*48),pf=new Float32Array(data),pu=new Uint32Array(data);
for(let k=0;k<3;k++){pf.set([.1,0,f.z,0,-1,0,0,0],k*12);pu.set([...f.owners,k],k*12+8)}let probes=resource(new Uint8Array(data));
let out=device.createBuffer({size:3*257*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}),read=device.createBuffer({size:3*257*16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
let bind=device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[[4,obj],[6,camera],[9,lows],[11,mat],[15,probes],[16,out]].map(([binding,buffer])=>({binding,resource:{buffer}}))});
let e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipe);p.setBindGroup(0,bind);p.dispatchWorkgroups(Math.ceil(3*257/32));p.end();e.copyBufferToBuffer(out,0,read,0,3*257*16);device.queue.submit([e.finish()]);await read.mapAsync(GPUMapMode.READ);let lanes=Array.from(new Float32Array(read.getMappedRange()));let v=[];for(let band=0;band<3;band++){let q=[0,0,0,1];for(let lane=0;lane<257;lane++){let j=(band*257+lane)*4;for(let k=0;k<3;k++)q[k]+=lanes[j+k];q[3]&=lanes[j+3]===1;}v.push(...q);}read.unmap();cases.push({kind:f.kind,values:v,lanes,ms:performance.now()-begin});for(let b of [obj,lows,camera,mat,probes,out,read])b.destroy();}
device.destroy();return{adapterInfo,messages,cases,errors};
},{code,fixtures});
const expected={shadow:{direct:0,bounce:[.001087877362033,.002175754724066,.007615141534232],hits:256},lit:{direct:.04083347487087,bounce:[.001573573184764,.003147146369528,.01101501229335],hits:256},blocked:{direct:0,bounce:[0,0,0],hits:0},dark:{direct:0,bounce:[0,0,0],hits:256},'dark-lit':{direct:.04083347487087,bounce:[0,0,0],hits:256}};
let comparisons=[];for(let f of result.cases??[])for(let k=0;k<3;k++){let [d,b,h,s]=f.values.slice(k*4,k*4+4),ex=expected[f.kind];let pass=Math.abs(d-ex.direct)<=1e-6&&Math.abs(b-ex.bounce[k])<=1e-6&&h===ex.hits&&s===1&&d+b<=.7&&(ex.direct!==0||d===0)&&(ex.bounce[k]!==0||b===0);comparisons.push({kind:f.kind,band:k,d,b,h,s,pass,expected:ex});}
let receipt={...result,comparisons,passed:comparisons.length===15&&comparisons.every(c=>c.pass)&&!result.errors?.length,shaderSHA256:crypto.createHash('sha256').update(code).digest('hex'),fixtures,nativeWitness:'native-bounce-values.log exact native witness source, f64 geometry reproduced from authored native fixture; 16x16 midpoint pairs and same actual plane ray intersections DD'};
fs.writeFileSync(out+'/spectral-bounce-receipt.json',JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt,null,2));if(!receipt.passed)process.exitCode=1;
}finally{clearTimeout(t);await browser?.close();server.close()}
