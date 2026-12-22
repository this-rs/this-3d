const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-stage-budget\/[\w.-]+|examples\/asset-first-visible\/fixture\.mjs|examples\/asset-witness\/banner\.mjs|examples\/textured-rig-lifetime\/checker\.mjs|examples\/loaded-glb-profile\/(?:rig|models)\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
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
      window.stageAudit=()=>({images:images.map(image=>[image.width,image.height]),rejected,
        blobs:{created:urls.length,revoked,live:live.size}});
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
    await page.goto(origin+'/examples/asset-stage-budget/index.html?manual');
    await page.waitForFunction(()=>window.assetStageBudget,null,{timeout:8000});
    await page.evaluate(()=>window.assetStageBudget.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Staging witness timed out')),120000);});
        return await Promise.race([window.assetStageBudget.run(()=>window.stageAudit()),deadline]);
      }finally{clearTimeout(timer);}
    });
    const {ceiling,charges,attempts,before,over,failed,staged,detached,commitFrame,after,end}=result;
    const empty=[0,0],live=[128,128],small=[2,2];
    // One checker and one small banner a view, whatever the number of their placements.
    const textures=[live,small];
    const closed=n=>Array(n).fill(empty);
    const audit=(images,created,rejected=0)=>({images,rejected,blobs:{created,revoked:created,live:0}});
    const equalOld=state=>{
      assert.equal(state.object,before.object);
      assert.deepEqual(state.frame,before.frame);
      assert.equal(state.cpuGeometryBytes,before.cpuGeometryBytes);
    };
    assert.deepEqual(charges,{normal:1317712,candidate:1317712,excessive:1521208,malformed:1317980});
    assert.ok(charges.normal+charges.excessive>ceiling.decodedBytes);
    assert.ok(charges.normal+charges.malformed<=ceiling.decodedBytes);
    assert.ok(before.frame.pixels.old>100&&before.frame.pixels.candidate===0);
    assert.deepEqual(before.images,audit(textures,2));
    equalOld(over);equalOld(failed);equalOld(detached);
    assert.equal(over.error,'Overlapping decoded-byte budget exceeded before candidate load');
    assert.equal(over.attempts,0);
    assert.deepEqual(over.images,before.images);
    assert.equal(failed.error,'GLB: failed to decode embedded texture for asset fault-banner');
    assert.equal(failed.attempts,1);
    assert.deepEqual(over.state,before.state);
    assert.deepEqual(failed.state,before.state);
    assert.deepEqual(failed.images,audit([...textures,...closed(2)],5,1));
    assert.deepEqual(attempts.map(a=>a.state.reserved),[charges.malformed,charges.candidate]);
    for(const entry of attempts)assert.deepEqual(entry.frame,before.frame);
    assert.deepEqual(detached.images,audit([...textures,...closed(2),...textures],7,1));
    assert.deepEqual(staged,{...detached.state,cpuGeometryBytes:before.cpuGeometryBytes*2});
    assert.ok(staged.cpuGeometryBytes<=ceiling.cpuGeometryBytes);
    assert.ok(commitFrame.pixels.old===0&&commitFrame.pixels.candidate>100);
    assert.equal(after.state.currentBytes,charges.candidate);assert.equal(after.state.stagedBytes,0);
    assert.notEqual(after.object,before.object);
    assert.deepEqual(after.frame.pixels,commitFrame.pixels);
    assert.equal(after.frame.geometries,before.frame.geometries);
    assert.equal(after.frame.textures,before.frame.textures);
    assert.deepEqual(after.images,audit([...closed(4),...textures],7,1));
    assert.deepEqual(end.state,{currentBytes:0,stagedBytes:0,reserved:0});
    assert.deepEqual(end.frame,{calls:0,triangles:0,geometries:0,textures:1,pixels:{old:0,candidate:0}});
    assert.deepEqual(end.images,audit(closed(6),7,1));
    const issued=await page.evaluate(()=>window.stageAuditUrls());
    assert.deepEqual(external,[]);
    assert.deepEqual(postBootstrap,issued);
    assert.ok(issued.every(url=>url.startsWith('blob:'+origin+'/')));
    const faultUrl=issued[4];
    assert.ok(errors.every(e=>e.kind==='console'&&(
      e.message===`THREE.GLTFLoader: Couldn't load texture ${faultUrl}`||
      (e.url===faultUrl&&e.message==='Failed to load resource: net::ERR_FILE_NOT_FOUND')
    )),JSON.stringify(errors));
    assert.ok(resourceFailures.every(e=>e.url===faultUrl&&e.errorText==='net::ERR_FILE_NOT_FOUND'),
      JSON.stringify(resourceFailures));
    console.log(JSON.stringify({version:browser.version(),backend,postBootstrapBlobRequests:issued.length,
      externalRequests:external.length,...result},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
