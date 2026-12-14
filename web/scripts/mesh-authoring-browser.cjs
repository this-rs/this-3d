const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/mesh-authoring\/(?:index\.html|witness\.mjs|wasm\/mesh_edit(?:_bg)?\.(?:js|wasm))|(?:authoring|src)\/[\w-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/rapier\.mjs|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
async function main(){
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(!files.test(path)||path.includes('..'))return res.writeHead(404).end();
    const mime={'.html':'text/html','.wasm':'application/wasm'}[extname(path)]??'text/javascript';
    try{const data=await readFile(resolve(root,'.'+path));res.writeHead(200,{'Content-Type':mime}).end(data);}
    catch{res.writeHead(404).end();}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
      args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage();
    const blocked=[];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin&&files.test(url.pathname))return route.continue();
      blocked.push(url.href);
      return route.abort();
    });
    await page.goto(origin+'/examples/mesh-authoring/index.html');
    await page.waitForFunction(()=>window.meshAuthoring!==undefined);
    const r=await page.evaluate(()=>window.meshAuthoring);
    assert.deepEqual(blocked,[]);
    assert.equal(r.initialTriangles,3200);
    assert.equal(r.highTriangles,204800);
    assert.equal(r.parts,6);
    assert.deepEqual([r.originalPeak,r.sculptPeak],[0,.95]);
    assert.ok(r.excessEdited&&r.excessCooked&&r.deterministic);
    assert.ok(r.liteSceneBytes<1024&&r.sameWorldNode&&r.sameCollider&&r.exactReceipts);
    assert.ok(r.sameProbe&&r.probeY>.15&&r.probeY<.25);
    assert.ok(r.flatForeground>100);
    assert.deepEqual(r.samples.map(s=>s.id),['near','medium','far','near']);
    assert.deepEqual(r.samples.map(s=>s.triangles),[204800,51200,3200,204800]);
    assert.deepEqual(r.samples.map(s=>s.tick),[40,60,80,100]);
    assert.ok(r.samples.every(s=>s.foreground>100&&s.changedPixels>100));
    console.log(JSON.stringify({chrome:browser.version(),...r},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
