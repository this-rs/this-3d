const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-assembled-budget\/[\w.-]+|examples\/asset-witness\/banner\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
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
      const images=[],live=new Set(),urls=[];
      let revoked=0;
      URL.createObjectURL=function(value){
        const url=create.call(URL,value);live.add(url);urls.push(url);return url;
      };
      URL.revokeObjectURL=function(url){
        revoke.call(URL,url);if(live.delete(url))revoked++;
      };
      window.createImageBitmap=async function(...args){
        const image=await decode.apply(window,args);
        images.push(image);return image;
      };
      window.budgetAudit={
        read:()=>({sizes:images.map(image=>[image.width,image.height]),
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
      await page.goto(origin+'/examples/asset-assembled-budget/index.html');
      await page.waitForFunction(()=>window.assetAssembledWitness,null,{timeout:8000});
      await page.evaluate(()=>window.assetAssembledWitness.prepareModules().then(()=>undefined));
      postBootstrap.length=0;requestUrls.clear();sealed=true;
      const result=await page.evaluate(async phase=>{
        let timer;
        try{
          const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Assembled budget witness timed out')),120000);});
          return await Promise.race([window.assetAssembledWitness.run(window.budgetAudit,phase),deadline]);
        }finally{clearTimeout(timer);}
      },phase);
      const urls=await page.evaluate(()=>window.budgetAudit.urls());
      assert.deepEqual(postBootstrap,urls);
      assert.ok(urls.every(url=>url.startsWith('blob:'+origin+'/')));
      return {result,urls};
    }

    const {result}=await run();
    const {oldFootprint,exact,equal,frozen,rejection,afterReject,disposed}=result;
    assert.deepEqual(exact,equal);
    assert.ok(frozen);
    assert.equal(exact.geometryBufferBytes-oldFootprint.geometryBufferBytes,140);
    assert.equal(exact.materials-oldFootprint.materials,1);
    assert.equal(exact.textures-oldFootprint.textures,1);
    assert.equal(exact.sourceTexels-oldFootprint.sourceTexels,128*128);
    for(const key of Object.keys(exact)){
      assert.deepEqual(rejection[key],{name:'RangeError',message:`Assembled scene exceeds ${key}: ${exact[key]} > ${exact[key]-1}`});
    }
    assert.equal(result.labels,0);
    assert.deepEqual(result.before,result.after);
    for(const counts of [result.before,result.pixels])assert.ok(counts.red>30&&counts.amber>30,JSON.stringify(counts));
    assert.equal(afterReject.sizes.length,6);
    assert.ok(afterReject.sizes[0][0]>0&&afterReject.sizes[0][1]>0);
    assert.deepEqual(afterReject.sizes.slice(1),Array.from({length:5},()=>[0,0]));
    assert.deepEqual(disposed,{sizes:Array.from({length:7},()=>[0,0]),urls:{created:7,revoked:7,live:0}});
    assert.deepEqual([external,errors,resourceFailures],[[],[],[]]);
    const {result:resident}=await run('resident');
    assert.ok(resident.available);
    assert.deepEqual(resident.individual.map(x=>x.sourceTexels),[4,4]);
    assert.deepEqual(resident.retained,{views:1,...resident.individual[0]});
    assert.equal(resident.reject,'Resident assembly exceeds sourceTexels: 8 > 4');
    assert.deepEqual(resident.blocked,resident.retained);
    assert.equal(resident.afterRejectLabels,0);
    assert.deepEqual(resident.after,resident.before);
    assert.deepEqual(resident.deniedBitmaps,[[0,0],[0,0],[2,2],[0,0]]);
    const empty={views:0,geometryBufferBytes:0,materials:0,textures:0,sourceTexels:0};
    assert.deepEqual(resident.empty,empty);
    assert.deepEqual(resident.rollback,{sameError:true,labels:0,restoreListeners:0,stats:empty,
      bitmaps:Array.from({length:5},()=>[0,0])});
    assert.deepEqual(resident.recovered.stats,resident.retained);
    assert.equal(resident.recovered.labels,2);
    assert.ok(resident.recovered.pixels.red>30&&resident.recovered.pixels.amber>30);
    assert.deepEqual(resident.final,empty);
    assert.deepEqual(resident.disposed,{sizes:Array.from({length:6},()=>[0,0]),urls:{created:6,revoked:6,live:0}});
    assert.deepEqual([external,errors,resourceFailures],[[],[],[]]);
    console.log(JSON.stringify({backend,...result,resident},null,2));
  }finally{
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
