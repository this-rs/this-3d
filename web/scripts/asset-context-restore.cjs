const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-context-restore\/[\w.-]+|examples\/asset-witness\/banner\.mjs|(?:src|presentation)\/[\w-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/rapier\.mjs|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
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
      const live=new Set(),urls=[],images=[],restoreListeners=new Set();
      const add=HTMLCanvasElement.prototype.addEventListener,remove=HTMLCanvasElement.prototype.removeEventListener;
      let revoked=0,rejected=0;
      HTMLCanvasElement.prototype.addEventListener=function(type,listener,options){
        if(type==='webglcontextrestored')restoreListeners.add(listener);
        return add.call(this,type,listener,options);
      };
      HTMLCanvasElement.prototype.removeEventListener=function(type,listener,options){
        if(type==='webglcontextrestored')restoreListeners.delete(listener);
        return remove.call(this,type,listener,options);
      };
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
      window.stageAudit=()=>({images:images.map(image=>[image.width,image.height]),rejected,
        blobs:{created:urls.length,revoked,live:live.size},restoreListeners:[...restoreListeners].map(handler=>handler.name)});
      window.stageAuditUrls=()=>urls.slice();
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
    await page.goto(origin+'/examples/asset-context-restore/index.html?manual');
    await page.waitForFunction(()=>window.assetContextRestore,null,{timeout:8000});
    await page.evaluate(()=>window.assetContextRestore.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Context-restore witness timed out')),120000);});
        return await Promise.race([window.assetContextRestore.run(()=>window.stageAudit()),deadline]);
      }finally{clearTimeout(timer);}
    });
    assert.equal(result.supported,true,result.reason);
    const {initial,held,afterRestore,caughtUp,final,events,released}=result;
    const validWarm=f=>assert.ok(f.red>80&&f.amber>80&&Number.isFinite(f.centroid));
    for(const f of [initial,held,afterRestore,caughtUp,final])validWarm(f);
    assert.ok(held.centroid>initial.centroid+20,'animation is actually visible before loss');
    const background=Array.from({length:4},()=>[16,24,39,255]);
    assert.deepEqual(held.corners,background);
    assert.deepEqual(afterRestore.corners,background,'mounted clear color survives restoring the renderer');
    for(const color of ['red','amber'])
      assert.ok(Math.abs(afterRestore[color]-held[color])<=held[color]*.02,'restored checker covers the same area');
    assert.ok(Math.abs(afterRestore.centroid-held.centroid)<1,'restored checker stays at the held pose');
    assert.ok(caughtUp.centroid<held.centroid-10,'catch-up frame uses current tick, not stale held animation');
    assert.deepEqual(events,[{name:'webglcontextlost',defaultPrevented:true,lost:true},
      {name:'webglcontextrestored',defaultPrevented:false,lost:false}]);
    assert.equal(result.stillLost,true);assert.equal(result.drawIfLost,'suspended');
    assert.equal(result.drawCountAtLoss,result.drawCountWhileLost);
    assert.equal(result.suspended,1);
    assert.deepEqual(result.visibleBefore,result.visibleWhileLost);
    assert.deepEqual(result.visibleBefore,result.visibleRestored);
    assert.notDeepEqual(result.physicalBefore,result.physicalWhileLost);
    assert.equal(result.worldTickWhileLost,100);
    assert.deepEqual(result.visibleCatchup[0].position,result.physicalWhileLost.position);
    assert.ok(result.beforeBoneX>1&&result.catchupBoneX<result.beforeBoneX);
    assert.equal(result.restoredBoneX,result.beforeBoneX);
    assert.deepEqual(result.afterIds,result.beforeIds,'reuse original geometry, materials and texture objects');
    assert.deepEqual(result.openBitmap,[2,2]);
    assert.equal(result.receipts.length,120);
    assert.ok(result.receipts.some(receipt=>receipt.events.some(event=>event.blocked)));
    assert.deepEqual(result.receipts,result.headlessReceipts);
    assert.deepEqual(result.walker,result.headlessWalker);
    const live={images:[[2,2]],rejected:0,blobs:{created:1,revoked:1,live:0},
      restoreListeners:result.observedBefore.restoreListeners};
    assert.ok(live.restoreListeners.includes('restore'),'the listener that puts the clear color and the light of the sky back is installed');
    assert.deepEqual(result.observedBefore,live);
    assert.deepEqual(result.observedRestored,live,'restoring context must not decode another image');
    assert.deepEqual(released.lifecycle,{geometry:1,material:1,map:1,palette:1});
    assert.equal(released.disposedDraw,'renderer: disposed');
    assert.equal(released.palette,true);
    assert.deepEqual(released.bitmap,[0,0]);
    assert.deepEqual(released.observed,{...live,images:[[0,0]],restoreListeners:[]});
    assert.deepEqual(errors,[]);assert.deepEqual(resourceFailures,[]);assert.deepEqual(external,[]);
    const issued=await page.evaluate(()=>window.stageAuditUrls());
    assert.deepEqual(postBootstrap,issued);
    assert.ok(issued.every(url=>url.startsWith('blob:'+origin+'/')));
    const {receipts,headlessReceipts,...summary}=result;
    console.log(JSON.stringify({version:browser.version(),backend,postBootstrapBlobRequests:issued.length,
      externalRequests:external.length,matchingReceipts:receipts.length,...summary},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
