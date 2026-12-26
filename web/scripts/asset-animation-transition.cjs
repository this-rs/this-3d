const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-animation-transition\/[\w.-]+|examples\/asset-witness\/banner\.mjs|(?:src|presentation)\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const backend=process.env.GL_BACKEND??'software';
function link(server){
  return new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
}
function verify(result){
  const {before,start,middle,done,scrub,denied,afterDenied,rested}=result;
  const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-5,`${actual} ≉ ${expected}`);
  close(before.poses[0],1.1);close(before.poses[1],1.1);
  close(start.poses[0],1.1);close(start.poses[1],-.7);
  assert.ok(result.blendAvailable&&result.skinsIndependent);
  assert.deepEqual(result.clips,['wave','settle']);
  assert.deepEqual(start.frame[0],before.frame[0]);
  assert.ok(before.frame[1].centroid-start.frame[1].centroid>40);
  close(middle.poses[0],.125);close(done.poses[0],-.45);
  for(const sample of [before,start,middle,done])for(const field of sample.frame)assert.ok(field.red>20&&field.amber>20);
  assert.ok(start.frame[0].centroid-middle.frame[0].centroid>15);
  assert.ok(middle.frame[0].centroid-done.frame[0].centroid>10);
  assert.deepEqual(middle,scrub);
  assert.deepEqual(denied,['Unapproved animation clip','Animation crossfade overlaps a retained transition',
    'Invalid animation fade length']);
  assert.deepEqual(afterDenied,middle);
  assert.deepEqual(rested,[0,0]);
  assert.deepEqual(result.heldAuthority,result.authorityAfter);
  assert.deepEqual(result.released,{images:[[0,0]],rejected:0,blobs:{created:1,revoked:1,live:0}});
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
      window.animationTransitionAudit=()=>({images:images.map(image=>[image.width,image.height]),rejected,
        blobs:{created:urls.length,revoked,live:live.size}});
      window.animationTransitionAuditUrls=()=>urls.slice();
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
    await page.goto(origin+'/examples/asset-animation-transition/index.html?manual');
    await page.waitForFunction(()=>window.assetAnimationTransition,null,{timeout:8000});
    await page.evaluate(()=>import('/src/asset-three.js').then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Animation transition witness timed out')),120000);});
        return await Promise.race([window.assetAnimationTransition.run(()=>window.animationTransitionAudit()),deadline]);
      }finally{clearTimeout(timer);}
    });
    const issued=await page.evaluate(()=>window.animationTransitionAuditUrls());
    assert.deepEqual(postBootstrap,issued);
    assert.equal(issued.length,1);
    assert.ok(issued.every(url=>url.startsWith('blob:'+origin+'/')));
    assert.deepEqual(errors,[]);assert.deepEqual(resourceFailures,[]);assert.deepEqual(external,[]);
    verify(result);
    console.log(JSON.stringify({version:browser.version(),glBackend:backend,...result},null,2));
    console.log('Animation crossfade over a transition: OK');
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
