const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createHash}=require('node:crypto');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const wasm=resolve(process.env.TERRAIN_WASM??resolve(root,'../examples/terrain-budget-consumer/target/wasm32-unknown-unknown/debug/terrain_budget_consumer.wasm'));
const three=resolve(process.env.TERRAIN_THREE_ROOT??resolve(root,'node_modules/three'));
const files=/^\/(?:terrain\.wasm|examples\/terrain-union\/[\w.-]+|node_modules\/three\/build\/[\w.-]+\.js)$/;
function verify({blank,snapshots,unchangedAfterDenial,exactBlankAfterClear}){
  assert.equal(unchangedAfterDenial,true);
  assert.equal(exactBlankAfterClear,true);
  assert.deepEqual(snapshots.map(p=>p.name),['cold','expand','denied','shrink','clear']);
  assert.deepEqual(snapshots.map(p=>p.status),[0,0,1,0,0]);
  assert.deepEqual(snapshots.map(p=>p.count),[12,15,15,12,0]);
  assert.deepEqual(snapshots.map(p=>p.samples),[4332,1083,0,0,0]);
  assert.deepEqual(snapshots.map(p=>[p.added,p.removed]),[[12,0],[3,0],[0,0],[0,3],[0,12]]);
  assert.deepEqual(snapshots.map(p=>p.transfer.retained.length),[0,12,15,12,0]);
  assert.deepEqual(snapshots.map(p=>p.transfer.fresh.length),[12,3,0,0,0]);
  assert.deepEqual(snapshots.map(p=>p.transfer.copiedBytes),[184704,46176,0,0,0]);
  assert.deepEqual(snapshots.map(p=>p.cacheBytes),[184704,230880,230880,184704,0]);
  assert.deepEqual(snapshots.map(p=>p.cpuBytes),snapshots.map(p=>p.cacheBytes));
  assert.deepEqual(snapshots.map(p=>p.disposed),[0,0,0,3,15]);
  assert.deepEqual(snapshots.map(p=>p.seamComparisons),[289,374,374,289,0]);
  assert.deepEqual(snapshots.map(p=>p.frame.geometries),[12,15,15,12,0]);
  assert.deepEqual(snapshots.map(p=>p.frame.draws),[12,15,15,12,0]);
  assert.deepEqual(snapshots.map(p=>p.frame.triangles),[6144,7680,7680,6144,0]);
  assert.ok(snapshots.slice(0,-1).every(p=>p.frame.colored>1000));
  const [cold,expand,denied,shrink,clear]=snapshots;
  assert.notEqual(cold.frame.pixelDigest,expand.frame.pixelDigest);
  assert.deepEqual(expand.frame,denied.frame);
  assert.notEqual(shrink.frame.pixelDigest,expand.frame.pixelDigest);
  assert.deepEqual(clear.frame,blank);
  assert.equal(blank.colored,0);
}
async function main(){
  const wasmBytes=await readFile(wasm); // Pin this local artifact for all requests in the run.
  const sha256=createHash('sha256').update(wasmBytes).digest('hex');
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    try{
      if(req.method!=='GET'||!files.test(pathname)||pathname.includes('..'))throw new Error('not served');
      const path=pathname==='/terrain.wasm'?wasm:
        pathname.startsWith('/node_modules/three/')?resolve(three,pathname.slice('/node_modules/three/'.length)):
          resolve(root,'.'+pathname);
      const body=pathname==='/terrain.wasm'?wasmBytes:await readFile(path);
      res.writeHead(200,{'Content-Type':extname(path)==='.wasm'?'application/wasm':extname(path)==='.html'?'text/html':'text/javascript',
        'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'"});
      res.end(body);
    }catch{res.writeHead(404).end();}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage({viewport:{width:720,height:540},serviceWorkers:'block'});
    const blocked=[],errors=[],wasmStatuses=[];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||!files.test(url.pathname)){blocked.push(url.href);return route.abort();}
      return route.continue();
    });
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    page.on('response',response=>{if(response.url()===origin+'/terrain.wasm')wasmStatuses.push(response.status());});
    await page.goto(origin+'/examples/terrain-union/index.html?manual');
    await page.waitForFunction(()=>window.terrainUnion,null,{timeout:8000});
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Terrain witness timed out')),30000);});
        return await Promise.race([window.terrainUnion.run(),deadline]);
      }finally{clearTimeout(timer);}
    });
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    assert.deepEqual(wasmStatuses,[200]);
    verify(result);
    console.log(JSON.stringify({version:browser.version(),wasm,sha256,three,wasmStatuses,...result},null,2));
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
