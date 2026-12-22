const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/textured-rig-lifetime\/[\w.-]+|examples\/asset-witness\/banner\.mjs|(?:src|presentation)\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const number=(name,fallback)=>process.env[name]===undefined?fallback:Number(process.env[name]);
const config={rigs:number('RIGS',12),cycles:number('CYCLES',8)};
const backend=process.env.GL_BACKEND??'software';
async function main(){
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
      args:['--no-proxy-server',...(backend==='software'?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
    const page=await browser.newPage({viewport:{width:720,height:540},serviceWorkers:'block'});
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
    await page.goto(origin+'/examples/textured-rig-lifetime/index.html?manual');
    await page.waitForFunction(()=>window.texturedRigLifetime,null,{timeout:8000}).catch(e=>{
      throw new Error('Witness startup failed: '+JSON.stringify({errors,denied}),{cause:e});
    });
    await page.evaluate(()=>window.texturedRigLifetime.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async config=>{
      // Report a bounded failure rather than hanging if a decoder never settles.
      let timer;
      try{
        return await Promise.race([window.texturedRigLifetime.run(config),new Promise((_,fail)=>{
          timer=setTimeout(()=>fail(new Error('Witness run timed out')),120000);
        })]);
      }finally{clearTimeout(timer);}
    },config);
    assert.ok(errors.every(error=>/couldn.t load texture|ERR_FILE_NOT_FOUND/i.test(error)),JSON.stringify(errors));
    assert.deepEqual(denied,[],'no routed resource request after startup or external request at any time');
    assert.ok(loadRequests.every(url=>url.startsWith('blob:'+origin+'/')),'only same-origin embedded blob decodes');
    const {rigs,cycles,animationFrames,baseline,batches,rejected}=result;
    assert.equal(rigs,config.rigs);assert.equal(cycles,config.cycles);
    assert.deepEqual(baseline,{geometries:1,textures:baseline.textures,calls:1,triangles:2});
    assert.ok(Number.isInteger(baseline.textures)&&baseline.textures>=0);
    assert.equal(animationFrames,31*cycles);assert.equal(batches.length,cycles);
    for(const batch of batches){
      assert.equal(batch.assetNodes,rigs);
      assert.equal(batch.resourceCountDrift,0,'resource counts hold across animated frames');
      assert.deepEqual(batch.live,{geometries:1+rigs,textures:baseline.textures+rigs+1,calls:1+rigs,triangles:2+2*rigs});
      assert.deepEqual(batch.after,baseline,'scene replacement must retire renderer-managed resources');
      assert.deepEqual(batch.disposed,{geometry:rigs,material:rigs,map:rigs,boneTexture:rigs});
      // Every rig has its own bones; all of them show one checker.
      assert.deepEqual(batch.blobs,{created:1,revoked:1,live:0});
      if(batch.bitmaps.status!=='not-observable')assert.deepEqual(batch.bitmaps,{status:'observed',observed:1,closed:1});
      const [rest,wave,returned]=batch.frames;
      for(const f of batch.frames)assert.ok(f.red>1000&&f.amber>1000);
      assert.ok(wave.centroid>rest.centroid+6,'the moving joints must shift actual textured pixels');
      assert.deepEqual(rest,returned);
      assert.ok(batch.poses[0].every(x=>x===0)&&batch.poses[2].every(x=>x===0));
      assert.ok(new Set(batch.poses[1]).size>1&&batch.poses[1].every(x=>x>0),'separately animated rigs stay independent');
    }
    assert.match(rejected.failure,/failed to decode embedded texture for asset broken-rig/);
    assert.deepEqual(rejected.after,baseline);
    assert.deepEqual(rejected.blobs,{created:2,revoked:2,live:0});
    if(rejected.bitmaps.status!=='not-observable'){
      assert.deepEqual(rejected.bitmaps,{status:'observed',observed:1,closed:1});
      assert.equal(rejected.decodeRejections,1);
    }
    const resultLine={browser:browser.version(),backend,renderer:result.renderer,rigs,cycles,animationFrames,baseline,
      live:batches[0].live,after:batches.at(-1).after,
      warmPixelsFirstBatch:batches[0].frames,
      disposed:batches.reduce((n,b)=>Object.fromEntries(Object.keys(n).map(k=>[k,n[k]+b.disposed[k]])),
        {geometry:0,material:0,map:0,boneTexture:0}),
      bitmaps:batches.reduce((n,b)=>({observed:n.observed+b.bitmaps.observed,closed:n.closed+b.bitmaps.closed}),
        {observed:0,closed:0}),
      bitmapsObservation:batches[0].bitmaps.status,
      blobRequests:loadRequests.length,externalRequests:denied.length,
      rejected,gpuBytes:result.gpuBytes,jsHeapBytes:result.jsHeapBytes};
    console.log(JSON.stringify(resultLine,null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
