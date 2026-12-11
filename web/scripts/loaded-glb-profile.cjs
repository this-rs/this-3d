const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/loaded-glb-profile\/[\w.-]+|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const parameter=(name,fallback)=>process.env[name]===undefined?fallback:Number(process.env[name]);
const config={instances:parameter('INSTANCES',96),warmFrames:parameter('WARM_FRAMES',8),frames:parameter('FRAMES',24)};
const backend=process.env.GL_BACKEND??'software';
async function main(){
  assert.ok(['software','default'].includes(backend),'GL_BACKEND must be software or default');
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    try{
      if(req.method!=='GET'||!files.test(pathname)||pathname.includes('..'))throw new Error('not served');
      const body=await readFile(resolve(root,'.'+pathname));
      res.writeHead(200,{'Content-Type':extname(pathname)==='.html'?'text/html':'text/javascript',
        'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'"});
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
    assert.deepEqual(loadRequests,[],'embedded geometry needs no additional resource requests');
    assert.equal(result.workload.instances,config.instances);
    assert.equal(result.workload.variants,8);
    assert.equal(result.workload.decodedInstances,2*config.instances);
    const all=result.profiles['all-detail'],mixed=result.profiles.mixed;
    assert.equal(all.liteInstances,0);
    assert.ok(mixed.liteInstances>0&&mixed.liteInstances<config.instances,'mixed includes both near and far instances');
    assert.equal(all.expected.calls,2*config.instances);
    assert.equal(mixed.expected.calls,all.expected.calls-mixed.liteInstances);
    assert.ok(mixed.expected.triangles<all.expected.triangles);
    for(const {expected,renderCounts,cpuSubmissionMs,rafIntervalMs,activeGeometry} of [all,mixed]){
      assert.equal(renderCounts.length,config.frames*2);
      for(const actual of renderCounts)assert.deepEqual(actual,expected);
      assert.equal(cpuSubmissionMs.samples,config.frames*2);
      assert.equal(rafIntervalMs.samples,(config.frames-1)*2);
      assert.ok(activeGeometry.bytes>0&&activeGeometry.bytes<result.memory.residentGeometry.bytes);
      for(const stats of [cpuSubmissionMs,rafIntervalMs]){
        assert.ok(Number.isFinite(stats.p50)&&Number.isFinite(stats.p95)&&stats.p50>=0&&stats.p95>=stats.p50);
      }
    }
    const show=JSON.stringify({browser:browser.version(),platform:process.platform,arch:process.arch,
      backend,postBootstrapRequests:loadRequests.length,...result},(name,value)=>name==='renderCounts'?undefined:value,2);
    console.log(show);
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
