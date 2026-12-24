const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-witness\/[\w.-]+|(?:src|presentation)\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/rapier\.mjs)$/;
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
    await page.goto(origin+'/examples/asset-witness/index.html?manual');
    await page.waitForFunction(()=>window.assetWitness,null,{timeout:8000}).catch(e=>{
      throw new Error('Witness startup failed: '+JSON.stringify({errors,denied}),{cause:e});
    });
    await page.evaluate(()=>window.assetWitness.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      // Report a bounded failure rather than hanging if a decoder never settles.
      let timer;
      try{
        return await Promise.race([window.assetWitness.start(),new Promise((_,fail)=>{
          timer=setTimeout(()=>fail(new Error('Witness run timed out')),10000);
        })]);
      }finally{clearTimeout(timer);}
    });
    const rejected=await page.evaluate(()=>window.assetWitness.rejectInvalid());
    assert.match(rejected,/GLB.*header/i,'invalid signed asset must fail before loading');
    assert.deepEqual(errors,[]);
    const textureFailure=await page.evaluate(()=>window.assetWitness.rejectInvalid({brokenImage:true}));
    assert.match(textureFailure,/failed to decode embedded texture/i,'texture decode failure must reject loading');
    // Three logs its expected loader failure; reject unrelated errors.
    assert.ok(errors.every(error=>/couldn.t load texture|ERR_FILE_NOT_FOUND/i.test(error)),JSON.stringify(errors));
    assert.deepEqual(denied,[],'no routed resource request after startup or external request at any time');
    assert.ok(loadRequests.every(url=>url.startsWith('blob:'+origin+'/')),'no network request during asset decode/playback');
    assert.equal(result.blocked>0,true,'rail must stop the approaching walker');
    assert.ok(result.walker[0]<0,'walker must stay before the rail');
    assert.equal(result.identical,true);
    assert.deepEqual(result.receipts,result.headlessReceipts);
    assert.deepEqual(result.walker,result.headlessWalker);
    const [rest,bent,returned]=result.frames;
    for(const f of result.frames){
      assert.ok(f.red>80&&f.yellow>80,'both embedded texture colors must be visible in WebGL pixels');
      assert.equal(f.rootX,.375);
      assert.equal(f.meshX,rest.meshX);
    }
    assert.ok(bent.boneX>1&&bent.centroid>rest.centroid+20,'bone motion must visibly displace textured pixels');
    assert.deepEqual(returned,rest,'clip returns to initial pixel distribution and bone pose');
    assert.match(await page.getByRole('status').textContent(),/Headless receipts match/);
    console.log(JSON.stringify({version:browser.version(),blocked:result.blocked,walker:result.walker,
      warmPixels:result.frames.map(({red,yellow,centroid})=>({red,yellow,centroid})),
      embeddedBlobRequests:loadRequests.length,externalRequests:denied.length}));
    console.log('Assets of a catalogue, and nothing asked of the network: OK');
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
