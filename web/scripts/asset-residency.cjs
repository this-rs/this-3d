const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-residency\/[\w.-]+|examples\/textured-rig-lifetime\/checker\.mjs|examples\/loaded-glb-profile\/(?:rig|models)\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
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
    // Observe actual page-local URL lifetime without changing the loader.
    await page.addInitScript(()=>{
      const create=URL.createObjectURL,revoke=URL.revokeObjectURL,live=new Set();
      let created=0,revoked=0;
      URL.createObjectURL=function(value){
        const url=create.call(URL,value);live.add(url);created++;return url;
      };
      URL.revokeObjectURL=function(url){
        revoke.call(URL,url);if(live.delete(url))revoked++;
      };
      window.residencyBlobAudit=()=>({created,revoked,live:live.size});
    });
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
    await page.goto(origin+'/examples/asset-residency/index.html?manual');
    await page.waitForFunction(()=>window.residencyWitness,null,{timeout:8000}).catch(e=>{
      throw new Error('Witness startup failed: '+JSON.stringify({errors,denied}),{cause:e});
    });
    await page.evaluate(()=>window.residencyWitness.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      // Report a bounded failure rather than hanging if a decoder never settles.
      let timer;
      try{
        return await Promise.race([window.residencyWitness.run(),new Promise((_,fail)=>{
          timer=setTimeout(()=>fail(new Error('Witness run timed out')),120000);
        })]);
      }finally{clearTimeout(timer);}
    });
    assert.deepEqual(errors,[]);
    assert.deepEqual(denied,[],'no HTTP requests after module bootstrap');
    assert.ok(loadRequests.every(url=>url.startsWith('blob:'+origin+'/')),'textures come from page-local blobs');
    const {budget,charge,groups,baseline,steps,finished,lifecycle}=result;
    assert.equal(groups,3);
    assert.deepEqual(charge,{instances:5,decodedBytes:454824,texturePixels:16384});
    assert.ok(charge.decodedBytes*3>budget.decodedBytes&&charge.instances*3<=budget.instances&&
      charge.texturePixels*3<=budget.texturePixels,'the decoded-byte budget alone excludes the third sector');
    assert.deepEqual(steps.map(s=>s.ids),[
      ['a-west','b-center'],['a-west','b-center'],['b-center','c-east'],['a-west','b-center'],['a-west','b-center'],
    ]);
    assert.deepEqual(steps[1].requested,['b-center','a-west','c-east']);
    assert.deepEqual(steps[1].skipped,['c-east']);
    assert.deepEqual(steps[2].trace.map(e=>[e.kind,e.id]),[['evict','a-west'],['reserve','c-east'],['admit','c-east']]);
    assert.deepEqual(steps[3].trace.map(e=>[e.kind,e.id]),[['evict','c-east'],['reserve','a-west'],['admit','a-west']]);
    assert.equal(new Set(steps.map(s=>s.tokens['b-center'])).size,1,'unchanged view is retained, not rebuilt');
    assert.notEqual(steps[0].tokens['a-west'],steps[3].tokens['a-west'],'evicted view reloads with a new lifetime');
    for(const entry of [...steps.flatMap(s=>s.trace),...finished.trace]){
      for(const field of Object.keys(budget))assert.ok(entry.resident[field]+entry.reserved[field]<=budget[field]);
      if(entry.kind==='reserve')assert.deepEqual(entry.reserved,charge);
    }
    const first=steps[0].counters;
    assert.ok(first.cpuGeometryBytes>0&&first.geometries>baseline.geometries&&first.textures>baseline.textures);
    for(const step of steps){
      assert.deepEqual(step.counters,first,'equivalent resident sectors have the same measured resource footprint');
      assert.ok(Number.isInteger(step.withoutClothWarmPixels)&&step.withoutClothWarmPixels>=0);
      assert.ok(step.warmPixels>step.withoutClothWarmPixels+100,
        'the same frame without its cloth must lose the cloth warm pixels');
      assert.deepEqual(step.withoutCloth,{...first,calls:first.calls-step.ids.length,
        triangles:first.triangles-step.ids.length*6144},'negative control hides the cloth draws only');
    }
    const evictions=lifecycle.filter(e=>e.kind==='evict');
    assert.equal(evictions.length,4);
    for(const entry of evictions){
      assert.equal(entry.geometry,9);assert.equal(entry.map,1);assert.equal(entry.bone,1);
      assert.ok(['closed','not-observable'].includes(entry.bitmap));
      assert.ok(entry.after.geometries<first.geometries&&entry.after.textures<first.textures&&
        entry.after.cpuGeometryBytes<first.cpuGeometryBytes,'release is observed before the next decode');
    }
    assert.equal(loadRequests.length,4,'each admitted sector decodes one local checker texture');
    const blobAudit=await page.evaluate(()=>window.residencyBlobAudit());
    assert.deepEqual(blobAudit,{created:4,revoked:4,live:0});
    assert.deepEqual(finished.ids,[]);
    assert.deepEqual(finished.after,baseline);
    assert.deepEqual(finished.peak,{instances:10,decodedBytes:909648,texturePixels:32768});
    assert.equal(finished.approved.length,5,'eviction does not change catalog approval');
    const postBootstrapBlobRequests=loadRequests.length;
    // The same code also runs from the interactive page, not just its test hook.
    sealed=false;
    await page.goto(origin+'/examples/asset-residency/index.html');
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Camera: 0.'),null,{timeout:8000});
    sealed=true;
    await page.getByRole('button',{name:'East'}).click();
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Camera: 24. Resident: b-center, c-east.'),null,{timeout:8000});
    assert.deepEqual(errors,[]);assert.deepEqual(denied,[]);
    console.log(JSON.stringify({version:browser.version(),backend,postBootstrapBlobRequests,
      interactiveMove:true,externalRequests:denied.length,blobAudit,...result},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
