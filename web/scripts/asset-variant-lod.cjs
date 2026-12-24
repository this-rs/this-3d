const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-variant-lod\/[\w.-]+|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/rapier\.mjs)$/;
async function main(){
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    try{
      if(req.method!=='GET'||!files.test(pathname)||pathname.includes('..'))throw new Error('not served');
      const body=await readFile(resolve(root,'.'+pathname));
      res.writeHead(200,{'Content-Type':extname(pathname)==='.html'?'text/html':'text/javascript',
        'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob:; connect-src blob:; base-uri 'none'"});
      res.end(body);
    }catch{res.writeHead(404).end();}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-proxy-server']});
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
    await page.goto(origin+'/examples/asset-variant-lod/index.html?manual');
    await page.waitForFunction(()=>window.assetVariantLod,null,{timeout:8000}).catch(e=>{
      throw new Error('Witness startup failed: '+JSON.stringify({errors,denied}),{cause:e});
    });
    await page.evaluate(()=>window.assetVariantLod.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      // Report a bounded failure rather than hanging if a decoder never settles.
      let timer;
      try{
        return await Promise.race([window.assetVariantLod.run(),new Promise((_,fail)=>{
          timer=setTimeout(()=>fail(new Error('Witness run timed out')),10000);
        })]);
      }finally{clearTimeout(timer);}
    });
    assert.deepEqual(errors,[]);
    assert.deepEqual(denied,[],'no routed resource request after startup or external request at any time');
    assert.deepEqual(loadRequests,[],'untextured embedded models need neither HTTP nor blob resource fetches');
    const {frames,rendered,plain,replay}=result;
    assert.deepEqual(frames.map(f=>f.id),['gate-detail','gate-detail','gate-simple','gate-simple','gate-detail']);
    assert.deepEqual(frames.map(f=>f.changed),[false,false,true,false,true]);
    assert.deepEqual(frames.map(f=>f.triangles),[144,144,8,8,144]);
    for(const frame of frames){
      const high=frame.id==='gate-detail';
      assert.deepEqual(frame.visible,[high,!high],'only one loaded model is visible');
      assert.ok(high?frame.magenta>2000&&frame.cyan===0:frame.cyan>2000&&frame.magenta===0,
        'only the active LOD color appears in real WebGL pixels');
      assert.deepEqual(frame.gate,[.375,0,0]);assert.deepEqual(frame.quaternion,[0,0,0,1]);
      assert.deepEqual(frame.nodeIds,['gate','walker'],'far variant is not another scene/world identity');
    }
    assert.equal(rendered.length,120);
    assert.deepEqual(rendered,plain);
    assert.deepEqual(rendered,replay);
    assert.deepEqual(result.pose,result.headlessPose);
    assert.deepEqual(result.pose,result.replayPose);
    assert.equal(result.gateCheckpointUnchanged,true);
    for(const pose of result.gatePoses){
      assert.deepEqual(pose,{id:'gate',position:[.375,0,0],rotation:[0,0,0,1]});
    }
    assert.ok(result.blocked>0&&result.pose.position[0]<0,'same compound proxy blocks the walker');
    assert.match(await page.getByRole('status').textContent(),/Matching rendered, headless and restored receipts/);
    await page.getByRole('button',{name:'Move camera far'}).click();
    assert.match(await page.getByRole('status').textContent(),/gate-simple: 8/);
    await page.getByRole('button',{name:'Move camera near'}).click();
    assert.match(await page.getByRole('status').textContent(),/gate-detail: 144/);
    console.log(JSON.stringify({version:browser.version(),frames,blockedTicks:result.blocked,
      pose:result.pose,networkRequests:loadRequests.length}));
    console.log('Levels of an asset, by its pixels: OK');
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
