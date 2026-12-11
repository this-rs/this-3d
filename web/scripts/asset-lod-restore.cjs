const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-lod-restore\/[\w.-]+|examples\/asset-variant-lod\/variants\.mjs|examples\/asset-witness\/banner\.mjs|src\/[\w-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/rapier\.mjs|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const backend=process.env.GL_BACKEND??'software';
function link(server){
  return new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
}
function verify(result){
  const {early,before,beforeAudit,lost,heldDraws,suspended,skips,whileLost,staged,rejection,afterRefusal,
    restored,retained,restoredAudit,samples,final,afterCandidate,end,endAudit,closed,image}=result;
  assert.deepEqual(lost,{name:'webglcontextlost',prevented:true,lost:true});
  assert.deepEqual(restored,{name:'webglcontextrestored',prevented:false,lost:false});
  assert.equal(heldDraws,1);assert.equal(suspended,null);assert.equal(skips,1);
  assert.equal(early.views,1);assert.equal(early.materials,4);
  assert.deepEqual([staged.draws,staged.lost,staged.attached],[1,true,false]);
  assert.equal(staged.stats.views,2);assert.equal(staged.stats.materials,6);
  assert.ok(staged.stats.geometryBufferBytes>early.geometryBufferBytes);
  assert.equal(staged.stats.sourceTexels,early.sourceTexels);
  assert.deepEqual(rejection,{name:'RangeError',message:'Resident assembly exceeds materials: 8 > 6'});
  assert.deepEqual(afterRefusal,staged.stats);
  assert.notDeepEqual(whileLost.position,before.walker);
  assert.deepEqual(retained.walker,before.walker);
  assert.deepEqual(retained.background,before.background);
  assert.deepEqual(before.background,[16,24,39,255]);
  assert.equal(before.triangles,144);assert.equal(retained.triangles,144);
  assert.equal(before.cyan,0);assert.equal(retained.cyan,0);
  for(const key of ['magenta','red','amber']){
    assert.ok(before[key]>50,JSON.stringify(before));
    assert.ok(Math.abs(before[key]-retained[key])<=before[key]*.05,JSON.stringify(retained));
  }
  assert.deepEqual(samples.map(s=>s.id),['gate-detail','gate-detail','gate-simple','gate-simple','gate-detail']);
  assert.deepEqual(samples.map(s=>s.frame.triangles),[144,144,8,8,144]);
  assert.deepEqual(samples.map(s=>s.changed),[true,false,true,false,true]);
  for(const s of samples){
    const detail=s.id==='gate-detail';
    assert.ok(s.frame[detail?'magenta':'cyan']>50,JSON.stringify(s.frame));
    assert.equal(s.frame[detail?'cyan':'magenta'],0);
    assert.deepEqual(s.frame.walker,whileLost.position);
  }
  assert.deepEqual(beforeAudit,restoredAudit);
  assert.deepEqual(beforeAudit.images,[[2,2]]);
  assert.ok(beforeAudit.restoreListeners.includes('applyClearColor'));
  assert.equal(final.tick,120);
  assert.ok(final.sourceUnchanged&&final.gateUnchanged&&final.equalReceipts&&final.blocked>0);
  assert.deepEqual(final.pose,final.reference);
  assert.deepEqual(afterCandidate,early);
  assert.deepEqual(end,{views:0,geometryBufferBytes:0,materials:0,textures:0,sourceTexels:0});
  assert.deepEqual(closed,{before:1,after:1});
  assert.deepEqual(image,[0,0]);
  assert.deepEqual(endAudit,{images:[[0,0]],rejected:0,blobs:{created:1,revoked:1,live:0},restoreListeners:[]});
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
    await page.goto(origin+'/examples/asset-lod-restore/index.html?manual');
    await page.waitForFunction(()=>window.assetLodRestore,null,{timeout:8000});
    await page.evaluate(()=>window.assetLodRestore.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('LOD context-restore witness timed out')),120000);});
        return await Promise.race([window.assetLodRestore.run(()=>window.stageAudit()),deadline]);
      }finally{clearTimeout(timer);}
    });
    verify(result);
    assert.deepEqual(errors,[]);assert.deepEqual(resourceFailures,[]);assert.deepEqual(external,[]);
    const issued=await page.evaluate(()=>window.stageAuditUrls());
    assert.deepEqual(postBootstrap,issued);
    assert.equal(issued.length,1);
    assert.ok(issued[0].startsWith('blob:'+origin+'/'));
    console.log(JSON.stringify({version:browser.version(),glBackend:backend,...result},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
