const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-partial-cleanup\/[\w.-]+|examples\/asset-witness\/banner\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
async function main(){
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
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--no-proxy-server']});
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
    await page.goto(origin+'/examples/asset-partial-cleanup/index.html?manual');
    await page.waitForFunction(()=>window.partialAssetCleanup,null,{timeout:8000}).catch(e=>{
      throw new Error('Witness startup failed: '+JSON.stringify({errors,denied}),{cause:e});
    });
    sealed=true;
    const cases=await page.evaluate(async()=>{
      const rows=[];
      for(const row of [{broken:false,throughScene:true},{broken:true,throughScene:false},{broken:true,throughScene:true}]){
        rows.push(await window.partialAssetCleanup.run(row));
      }
      return rows;
    });
    const [valid,direct,scene]=cases;
    assert.equal(valid.failure,null);
    assert.deepEqual(valid.bitmap,{decoded:2,failed:0,sizes:[[0,0],[0,0]],closed:2});
    for(const result of cases){
      assert.equal(result.metadata.texturePixels,8,'catalog admits both embedded image headers');
      assert.deepEqual(result.blob,{creations:2,revocations:2,remaining:0});
    }
    for(const result of [direct,scene]){
      assert.match(result.failure,/failed to decode embedded texture for asset synthetic-two-image/);
      assert.deepEqual(result.bitmap,{decoded:1,failed:1,sizes:[[0,0]],closed:1});
    }
    assert.ok(errors.every(error=>/couldn.t load texture|ERR_FILE_NOT_FOUND/i.test(error)),JSON.stringify(errors));
    assert.deepEqual(denied,[]);
    assert.ok(loadRequests.every(url=>url.startsWith('blob:'+origin+'/')));
    console.log(JSON.stringify({version:browser.version(),cases,postBootstrapBlobRequests:loadRequests.length,externalRequests:denied.length},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
