const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-repeat-placement\/[\w.-]+|examples\/loaded-glb-profile\/rig\.mjs|examples\/textured-rig-lifetime\/checker\.mjs|examples\/asset-witness\/banner\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const backend=process.env.GL_BACKEND??'software';
function link(server){
  return new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
}
function verify(result,preflight){
  assert.equal(result.repeat,6);
  assert.ok(result.warm>1000);
  assert.deepEqual(result.ownership,{geometry:6,skeleton:6,material:6,bitmap:6});
  assert.equal(result.footprint.sourceTexels,6*128*128);
  assert.deepEqual(result.active.images,Array.from({length:6},()=>[128,128]));
  assert.deepEqual(result.released.images,Array.from({length:6},()=>[0,0]));
  assert.deepEqual(result.tooWide,{name:'TypeError',message:'GLB: invalid limit bytes'});
  assert.deepEqual(result.changedSupplier,{name:'TypeError',message:'GLB: invalid GLB 2.0 header'});
  assert.deepEqual(result.broken,Array.from({length:2},()=>({name:'TypeError',
    message:'GLB: failed to decode embedded texture for asset broken-banner'})));
  assert.deepEqual(result.finished,{images:Array.from({length:7},()=>[0,0]),rejected:2,
    blobs:{created:9,revoked:9,live:0}});
  assert.equal(preflight.onPlacement,2,'only the two unbranded calls must inspect again');
  assert.equal(preflight.throughDeepValidator,4,'two immutable catalog entries and two unbranded calls');
}
async function main(){
  assert.ok(['software','default'].includes(backend),'GL_BACKEND must be software or default');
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
  await link(server);
  let browser;
  try{
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--no-proxy-server',...(backend==='software'?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage({viewport:{width:820,height:620},serviceWorkers:'block'});
    // Test-only witnesses of native decoder closure and blob ownership.
    await page.addInitScript(()=>{
      const decode=window.createImageBitmap,create=URL.createObjectURL,revoke=URL.revokeObjectURL;
      const live=new Set(),urls=[],images=[];
      let revoked=0,rejected=0;
      URL.createObjectURL=function(value){
        const url=create.call(URL,value);live.add(url);urls.push(url);return url;
      };
      URL.revokeObjectURL=function(url){
        revoke.call(URL,url);if(live.delete(url))revoked++;
      };
      window.createImageBitmap=async function(...args){
        try{
          const image=await decode.apply(window,args);
          images.push(image);return image;
        }catch(error){rejected++;throw error;}
      };
      window.repeatPlacementAudit=()=>({images:images.map(image=>[image.width,image.height]),rejected,
        blobs:{created:urls.length,revoked,live:live.size}});
      window.repeatPlacementAuditUrls=()=>urls.slice();
    });
    let sealed=false;
    const external=[],postBootstrap=[],errors=[],requestUrls=new Map(),resourceFailures=[];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(sealed||url.origin!==origin||!files.test(url.pathname)){external.push(url.href);return route.abort();}
      return route.continue();
    });
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    cdp.on('Network.requestWillBeSent',({request,requestId})=>{
      if(sealed){postBootstrap.push(request.url);requestUrls.set(requestId,request.url);}
    });
    cdp.on('Network.loadingFailed',({requestId,errorText})=>{
      if(sealed)resourceFailures.push({url:requestUrls.get(requestId),errorText});
    });
    page.on('pageerror',e=>errors.push({kind:'page',message:e.message}));
    page.on('console',m=>{if(m.type()==='error')errors.push({kind:'console',message:m.text(),url:m.location().url});});
    await page.goto(origin+'/examples/asset-repeat-placement/index.html?manual');
    await page.waitForFunction(()=>window.assetRepeatPlacement,null,{timeout:8000});
    await page.evaluate(()=>import('/src/asset-three.js').then(()=>undefined));
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.startPreciseCoverage',{callCount:true,detailed:true});
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Repeat-placement witness timed out')),120000);});
        return await Promise.race([window.assetRepeatPlacement.run(()=>window.repeatPlacementAudit()),deadline]);
      }finally{clearTimeout(timer);}
    });
    const coverage=await cdp.send('Profiler.takePreciseCoverage');
    await cdp.send('Profiler.stopPreciseCoverage');
    const functions=coverage.result.find(script=>script.url===origin+'/src/asset-catalog.js')?.functions??[];
    const called=name=>functions.find(fun=>fun.functionName===name)?.ranges[0]?.count;
    const preflight={onPlacement:called('inspectLocalGlb'),throughDeepValidator:called('inspect')};
    const issued=await page.evaluate(()=>window.repeatPlacementAuditUrls());
    assert.deepEqual(postBootstrap,issued);
    assert.equal(issued.length,9);
    assert.ok(issued.every(url=>url.startsWith('blob:'+origin+'/')));
    const faultUrls=issued.slice(-2);
    assert.equal(errors.filter(e=>e.kind==='console'&&e.message.includes("Couldn't load texture")).length,2);
    assert.ok(errors.every(e=>e.kind==='console'&&(faultUrls.some(url=>e.message.includes(url))||
      (faultUrls.includes(e.url)&&e.message.includes('ERR_FILE_NOT_FOUND')))),JSON.stringify(errors));
    assert.ok(resourceFailures.every(e=>faultUrls.includes(e.url)),JSON.stringify(resourceFailures));
    assert.deepEqual(external,[]);
    verify(result,preflight);
    console.log(JSON.stringify({version:browser.version(),glBackend:backend,preflight,...result},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
