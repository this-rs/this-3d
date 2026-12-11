const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-mount-cancel\/[\w.-]+|examples\/asset-witness\/banner\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const backend=process.env.GL_BACKEND??'software';
function link(server){
  return new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
}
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
      const context=HTMLCanvasElement.prototype.getContext;
      const images=[],live=new Set(),urls=[];
      let revoked=0,webglRequests=0,decodeCalls=0,paused,release;
      const pausedGate=new Promise(resolve=>{paused=resolve;});
      const resumeGate=new Promise(resolve=>{release=resolve;});
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        if(type==='webgl2')webglRequests++;
        return context.call(this,type,...args);
      };
      URL.createObjectURL=function(value){
        const url=create.call(URL,value);live.add(url);urls.push(url);return url;
      };
      URL.revokeObjectURL=function(url){
        revoke.call(URL,url);if(live.delete(url))revoked++;
      };
      // The decoder is real. Only delivery of its second bitmap is paused.
      window.createImageBitmap=async function(...args){
        const id=++decodeCalls,image=await decode.apply(window,args);
        images.push(image);
        if(id===2){paused();await resumeGate;}
        return image;
      };
      window.mountRaceAudit={
        paused:pausedGate,release,
        read:()=>({sizes:images.map(image=>[image.width,image.height]),decodeCalls,webglRequests,
          urls:{created:urls.length,revoked,live:live.size}}),
        urls:()=>urls.slice(),
      };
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
    await page.goto(origin+'/examples/asset-mount-cancel/index.html?manual');
    await page.waitForFunction(()=>window.assetMountCancel,null,{timeout:8000});
    await page.evaluate(()=>window.assetMountCancel.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Asset mount cancellation witness timed out')),120000);});
        return await Promise.race([window.assetMountCancel.run(window.mountRaceAudit),deadline]);
      }finally{clearTimeout(timer);}
    });
    const {staged,aborted,before,after,oldResult,disposed}=result;
    const open=[2,2],closed=[0,0];
    assert.deepEqual(staged.labels,[]);assert.deepEqual(aborted,staged);
    assert.deepEqual(staged.audit.sizes,[open,open]);
    assert.equal(staged.audit.decodeCalls,2);
    assert.equal(staged.audit.webglRequests,0);
    assert.deepEqual(before.labels,['successor']);assert.deepEqual(before.audit.sizes,[open,open,open]);
    assert.equal(before.audit.decodeCalls,3);assert.ok(before.audit.webglRequests>0);
    assert.ok(before.pixels.red>80&&before.pixels.amber>80);
    assert.deepEqual(oldResult,{outcome:'rejected',sameReason:true,message:'Requester chose a newer view'},
      JSON.stringify({oldResult,labels:after.labels,decodeCalls:after.audit.decodeCalls,webglRequests:after.audit.webglRequests}));
    assert.deepEqual(after.labels,['successor'],'the abandoned build cannot append stale labels');
    assert.deepEqual(after.pixels,before.pixels);
    assert.deepEqual(after.audit,{...before.audit,sizes:[closed,closed,open],
      urls:{created:3,revoked:3,live:0}},'abandoned load is drained without a third asset or stale WebGL mount');
    assert.deepEqual(disposed,{labels:[],audit:{...after.audit,sizes:[closed,closed,closed]}});
    assert.deepEqual(errors,[]);assert.deepEqual(resourceFailures,[]);assert.deepEqual(external,[]);
    const issued=await page.evaluate(()=>window.mountRaceAudit.urls());
    assert.deepEqual(postBootstrap,issued);
    assert.ok(issued.every(url=>url.startsWith('blob:'+origin+'/')));
    console.log(JSON.stringify({version:browser.version(),backend,postBootstrapBlobRequests:issued.length,
      externalRequests:external.length,...result},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
