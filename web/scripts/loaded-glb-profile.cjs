const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/loaded-glb-profile\/[\w.-]+|examples\/textured-rig-lifetime\/checker\.mjs|(?:src|presentation|authoring)\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const parameter=(name,fallback)=>process.env[name]===undefined?fallback:Number(process.env[name]);
const config={instances:parameter('INSTANCES',96),rigs:parameter('RIGS',0),warmFrames:parameter('WARM_FRAMES',8),frames:parameter('FRAMES',24),gpuTiming:process.env.GPU_TIMING==='1',pixelProbe:process.env.PIXEL_PROBE==='1'};
const backend=process.env.GL_BACKEND??'software';
async function main(){
  assert.ok([undefined,'0','1'].includes(process.env.GPU_TIMING),'GPU_TIMING must be 0 or 1');
  assert.ok([undefined,'0','1'].includes(process.env.PIXEL_PROBE),'PIXEL_PROBE must be 0 or 1');
  assert.ok(['software','default'].includes(backend),'GL_BACKEND must be software or default');
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    try{
      if(req.method!=='GET'||!files.test(pathname)||pathname.includes('..'))throw new Error('not served');
      const body=await readFile(resolve(root,'.'+pathname));
      res.writeHead(200,{'Content-Type':extname(pathname)==='.html'?'text/html':'text/javascript',
        'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob:; connect-src blob:; base-uri 'none'"});
      res.end(body);
    }catch{res.writeHead(404).end();}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--no-proxy-server','--enable-precise-memory-info',
        ...(backend==='software'?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
    const page=await browser.newPage({viewport:{width:1040,height:840},serviceWorkers:'block'});
    const denied=[],loadRequests=[],errors=[];
    let sealed=false;
    await page.route('**/*',route=>{
      const url=route.request().url();
      if(sealed||new URL(url).origin!==origin||!files.test(new URL(url).pathname)){
        denied.push(url);return route.abort();
      }
      return route.continue();
    });
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    cdp.on('Network.requestWillBeSent',({request})=>{if(sealed)loadRequests.push(request.url);});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.goto(origin+'/examples/loaded-glb-profile/index.html?manual');
    await page.waitForFunction(()=>window.loadedGlbProfile,null,{timeout:8000}).catch(e=>{
      throw new Error('Witness startup failed: '+JSON.stringify({errors,denied}),{cause:e});
    });
    await page.evaluate(()=>window.loadedGlbProfile.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async config=>{
      let timer;
      try{
        return await Promise.race([window.loadedGlbProfile.run(config),new Promise((_,fail)=>{
          timer=setTimeout(()=>fail(new Error('Profile did not finish in 180 seconds')),180000);
        })]);
      }finally{clearTimeout(timer);}
    },config);
    assert.deepEqual(errors,[]);
    assert.deepEqual(denied,[],'no routed resource request after startup or external request at any time');
    assert.ok(loadRequests.every(url=>url.startsWith('blob:'+origin+'/')),'only embedded texture blobs, not HTTP');
    assert.equal(loadRequests.length,config.rigs,'each new rig decodes its own embedded texture');
    assert.equal(result.workload.instances,config.instances);
    assert.equal(result.workload.rigs,config.rigs);
    assert.equal(result.workload.variants,8+Number(config.rigs>0));
    assert.equal(result.workload.decodedInstances,2*config.instances+config.rigs);
    if(config.rigs){
      assert.deepEqual(result.workload.rigProfile,{id:'wave-cloth',vertices:3185,triangles:6144,joints:8,textureSide:128,clip:'wave'});
      assert.equal(result.memory.decodedRigTexturePixels,config.rigs*128*128);
      assert.ok(result.memory.rigGeometry.bytes>0&&result.memory.rigGeometry.bytes<result.memory.residentGeometry.bytes);
      for(const sample of [result.rigPixels.rest,result.rigPixels.wave])assert.ok(sample.red>100&&sample.amber>100);
      assert.ok(result.rigPixels.changed>100,'changing only animated joints must change actual textured pixels');
    }else{
      assert.equal(result.rigPixels,null);
      assert.equal(result.workload.rigProfile,null);
    }
    const all=result.profiles['all-detail'],mixed=result.profiles.mixed;
    assert.equal(all.liteInstances,0);
    assert.ok(mixed.liteInstances>0&&mixed.liteInstances<config.instances,'mixed includes both near and far instances');
    assert.equal(all.expected.calls,2*config.instances+config.rigs);
    assert.equal(mixed.expected.calls,all.expected.calls-mixed.liteInstances);
    assert.ok(mixed.expected.triangles<all.expected.triangles);
    for(const {expected,renderCounts,cpuSubmissionMs,rigSamplingMs,rafIntervalMs,activeGeometry} of [all,mixed]){
      assert.equal(renderCounts.length,config.frames*2);
      for(const actual of renderCounts)assert.deepEqual(actual,expected);
      assert.equal(cpuSubmissionMs.samples,config.frames*2);
      assert.equal(rafIntervalMs.samples,(config.frames-1)*2);
      if(config.rigs)assert.equal(rigSamplingMs.samples,config.frames*2);
      else assert.equal(rigSamplingMs,null);
      assert.ok(activeGeometry.bytes>0&&activeGeometry.bytes<result.memory.residentGeometry.bytes);
      for(const stats of [cpuSubmissionMs,rafIntervalMs,rigSamplingMs].filter(Boolean)){
        assert.ok(Number.isFinite(stats.p50)&&Number.isFinite(stats.p95)&&stats.p50>=0&&stats.p95>=stats.p50);
      }
    }
    const gpu=result.gpuTiming;
    if(!config.gpuTiming)assert.equal(gpu.status,'not-requested');
    if(gpu.method){
      assert.ok(config.gpuTiming);
      assert.equal(gpu.method,'EXT_disjoint_timer_query_webgl2/TIME_ELAPSED_EXT');
      assert.ok(gpu.counterBits>0);
      assert.deepEqual(gpu.passes.map(p=>p.mode),result.workload.order);
      for(const p of gpu.passes){
        assert.ok(p.samples<=p.attempted&&p.attempted<=config.frames);
        if(['disjoint','context-lost','unavailable'].includes(p.status))assert.equal(p.samples,0);
        if(p.status==='measured')assert.equal(p.samples,config.frames);
      }
    }else{
      assert.equal(gpu.status,config.gpuTiming?'unsupported':'not-requested');
      assert.deepEqual(gpu.passes,[]);
    }
    for(const [mode,profile] of Object.entries(result.profiles)){
      const samples=gpu.passes.filter(p=>p.mode===mode).reduce((n,p)=>n+p.samples,0);
      if(!samples)assert.equal(profile.gpuElapsedMs,null);
      else{
        const {p50,p95}=profile.gpuElapsedMs;
        assert.equal(profile.gpuElapsedMs.samples,samples);
        assert.ok(Number.isFinite(p50)&&Number.isFinite(p95)&&p50>=0&&p95>=p50);
      }
    }
    const verifyTail=stats=>{
      const values=[stats.p50,stats.p95,stats.p99,stats.max];
      assert.ok(values.every((v,i)=>Number.isFinite(v)&&v>=(i?values[i-1]:0)));
    };
    for(const profile of Object.values(result.profiles)){
      for(const stats of [profile.cpuSubmissionMs,profile.rafIntervalMs,profile.gpuElapsedMs].filter(Boolean))verifyTail(stats);
    }
    const pixel=result.pixelDensity;
    if(!config.pixelProbe)assert.equal(pixel,null);
    else{
      assert.deepEqual(pixel.order,[1,2,2,1]);
      assert.deepEqual(pixel.expected,all.expected);
      assert.deepEqual(pixel.gpuPasses.map(p=>p.ratio),gpu.method?pixel.order:[]);
      if(!gpu.method)assert.equal(pixel.gpuStatus,gpu.status);
      else{
        const valid=pixel.gpuPasses.filter(p=>p.status==='measured');
        assert.equal(pixel.gpuStatus,valid.length===4?'measured':pixel.gpuPasses.some(p=>p.samples>0)?'partial':'unavailable');
        for(const pass of pixel.gpuPasses){
          assert.ok(pass.samples<=pass.attempted&&pass.attempted<=config.frames);
          if(pass.status==='measured')assert.equal(pass.samples,config.frames);
          if(['disjoint','context-lost','unavailable'].includes(pass.status))assert.equal(pass.samples,0);
        }
      }
      for(const ratio of [1,2]){
        const profile=pixel.series[ratio],width=result.workload.width*ratio,height=result.workload.height*ratio;
        assert.deepEqual(profile.buffer,{ratio,width,height,pixels:width*height});
        assert.equal(profile.renderCounts.length,config.frames*2);
        for(const counts of profile.renderCounts)assert.deepEqual(counts,pixel.expected);
        assert.equal(profile.cpuSubmissionMs.samples,config.frames*2);
        assert.equal(profile.rafIntervalMs.samples,(config.frames-1)*2);
        assert.equal(profile.gpuElapsedMs?.samples??0,pixel.gpuPasses.filter(p=>p.ratio===ratio).reduce((n,p)=>n+p.samples,0));
        for(const stats of [profile.cpuSubmissionMs,profile.rafIntervalMs,profile.gpuElapsedMs].filter(Boolean))verifyTail(stats);
      }
      assert.equal(pixel.series[2].buffer.pixels,pixel.series[1].buffer.pixels*4);
    }
    const show=JSON.stringify({browser:browser.version(),platform:process.platform,arch:process.arch,
      backend,postBootstrapRequests:loadRequests.length,externalRequests:denied.length,...result},(name,value)=>name==='renderCounts'?undefined:value,2);
    console.log(show);
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
