const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-decode-pool\/[\w.-]+|examples\/asset-witness\/banner\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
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
      const images=[],live=new Set(),urls=[],starts=[];
      let revoked=0,calls=0,active=0,peak=0,rejected=0,paused,release;
      const pausedGate=new Promise(resolve=>{paused=resolve;});
      const resumeGate=new Promise(resolve=>{release=resolve;});
      URL.createObjectURL=function(value){
        const url=create.call(URL,value);live.add(url);urls.push(url);return url;
      };
      URL.revokeObjectURL=function(url){
        revoke.call(URL,url);if(live.delete(url))revoked++;
      };
      const sizes=()=>images.map(image=>[image.width,image.height]);
      // Chrome decodes all PNGs. The first result waits at a controlled
      // delivery gate, to let the test inspect outstanding GLB jobs.
      window.createImageBitmap=async function(...args){
        const id=++calls;
        starts.push({id,previous:sizes()});active++;peak=Math.max(peak,active);
        try{
          const image=await decode.apply(window,args);
          images.push(image);
          if(id===1){paused();await resumeGate;}
          return image;
        }catch(error){rejected++;throw error;}
        finally{active--;}
      };
      window.poolAudit={
        paused:pausedGate,release,
        read:()=>({sizes:sizes(),starts:starts.slice(),calls,active,peak,rejected,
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
    async function run(phase){
      sealed=false;
      await page.goto(origin+'/examples/asset-decode-pool/index.html');
      await page.waitForFunction(()=>window.assetPoolWitness,null,{timeout:8000});
      await page.evaluate(()=>window.assetPoolWitness.prepareModules().then(()=>undefined));
      postBootstrap.length=0;requestUrls.clear();sealed=true;
      const result=await page.evaluate(async phase=>{
        let timer;
        try{
          const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Decode pool witness timed out')),120000);});
          return await Promise.race([window.assetPoolWitness.run(phase,window.poolAudit),deadline]);
        }finally{clearTimeout(timer);}
      },phase);
      const urls=await page.evaluate(()=>window.poolAudit.urls());
      assert.deepEqual(postBootstrap,urls);
      assert.ok(urls.every(url=>url.startsWith('blob:'+origin+'/')));
      return {result,urls};
    }
    const {result:control}=await run('control');
    const live=[2,2],closed=[0,0];
    assert.equal(control.during.peak,2,'without a host pool, independent mounts can overlap');
    assert.deepEqual(control.during.starts,[{id:1,previous:[]},{id:2,previous:[live]}]);
    assert.deepEqual(control.during.sizes,[live,live]);assert.equal(control.during.active,1);
    assert.ok(control.pixels.red>80&&control.pixels.amber>80);
    assert.deepEqual(control.disposed.sizes,[closed,closed]);
    assert.deepEqual(control.disposed.urls,{created:2,revoked:2,live:0});
    assert.deepEqual(errors,[]);assert.deepEqual(resourceFailures,[]);
    const {result:pooled,urls}=await run('pool');
    assert.equal(pooled.available,true,'public async SceneV2 mount supports an optional host decode pool');
    const {full,overflow,canceledQueued,afterQueued,afterActiveAbort,canceledActive,rejectedDecode,afterError,pixels,finished,disposed}=pooled;
    assert.deepEqual(full.pool,{active:1,queued:1});
    assert.deepEqual(overflow,{outcome:'rejected',name:'RangeError',message:'Asset decode queue is full'});
    assert.deepEqual(canceledQueued,{outcome:'rejected',name:'Error',message:'Leave queue',sameReason:true});
    assert.deepEqual(afterQueued,{pool:{active:1,queued:0},audit:full.audit});
    assert.deepEqual(afterActiveAbort,full,'abort does not release an outstanding decode slot');
    assert.deepEqual(canceledActive,{outcome:'rejected',name:'Error',message:'Leave active request',sameReason:true});
    assert.deepEqual(rejectedDecode,{outcome:'rejected',name:'TypeError',
      message:'GLB: failed to decode embedded texture for asset broken'});
    assert.deepEqual(afterError.pool,{active:0,queued:0});
    assert.deepEqual(afterError.audit.starts,[{id:1,previous:[]},{id:2,previous:[closed]}],
      'queued decode can only start after the canceled GLB releases its bitmap');
    assert.equal(afterError.audit.rejected,1);
    assert.deepEqual(afterError.audit.urls,{created:2,revoked:2,live:0});
    assert.ok(pixels.red>80&&pixels.amber>80);
    assert.deepEqual(finished.pool,{active:0,queued:0});
    assert.deepEqual(finished.audit.sizes,[closed,live]);
    assert.deepEqual(disposed,{...finished.audit,sizes:[closed,closed]});
    assert.equal(disposed.calls,3);assert.equal(disposed.peak,1);assert.equal(disposed.rejected,1);
    assert.deepEqual(disposed.urls,{created:3,revoked:3,live:0});
    const faultUrl=urls[1];
    assert.ok(errors.every(e=>e.kind==='console'&&(
      e.message===`THREE.GLTFLoader: Couldn't load texture ${faultUrl}`||
      (e.url===faultUrl&&e.message==='Failed to load resource: net::ERR_FILE_NOT_FOUND')
    )),JSON.stringify(errors));
    assert.ok(resourceFailures.every(e=>e.url===faultUrl&&e.errorText==='net::ERR_FILE_NOT_FOUND'),
      JSON.stringify(resourceFailures));
    assert.deepEqual(external,[]);
    console.log(JSON.stringify({version:browser.version(),backend,externalRequests:external.length,control,pooled},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
