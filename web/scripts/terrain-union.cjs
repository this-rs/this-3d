const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createHash}=require('node:crypto');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const wasm=resolve(process.env.TERRAIN_WASM??resolve(root,'../examples/terrain-budget-consumer/target/wasm32-unknown-unknown/debug/terrain_budget_consumer.wasm'));
const three=resolve(process.env.TERRAIN_THREE_ROOT??resolve(root,'node_modules/three'));
const mode=process.env.TERRAIN_WITNESS??'union';
const witness={union:'terrainUnion',contact:'terrainContact',replacement:'terrainReplacement',brush:'terrainBrush',lod:'terrainLod','lod-iso':'terrainLod'}[mode];
const engine=resolve(process.env.TERRAIN_ENGINE_ROOT??resolve(root,'src'));
const rapier=resolve(process.env.TERRAIN_RAPIER??resolve(root,'node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs'));
const files=/^\/(?:terrain\.wasm|build\/leptos\/scene(?:\.js|_bg\.wasm)|rapier\.mjs|support\/staged-replacement\.js|engine\/[\w.-]+\.js|examples\/terrain-union\/[\w.-]+|node_modules\/three\/(?:build\/[\w.-]+|examples\/jsm\/(?:[\w-]+\/)*[\w.-]+)\.js)$/;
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
function verifyContact(r){
  assert.deepEqual([r.bytes,r.sourceReleased,r.steps],[30784,0,110]);
  assert.equal(r.controlSameRender,true);
  assert.equal(r.matchedHeadless,true);
  assert.deepEqual(r.rays.map(x=>x.x),[15,15.999,16,16.001,17]);
  for(const sample of r.rays){
    assert.ok(Number.isFinite(sample.physical)&&Number.isFinite(sample.visual)&&sample.up>.9);
    assert.ok(Math.abs(sample.physical-sample.visual)<1e-5,JSON.stringify(sample));
    if(sample.x<=16)assert.equal(sample.physical,sample.control);
    else assert.equal(sample.control,null);
  }
  for(const [red,green,blue,alpha] of r.seamPixels)assert.ok(green>red+18&&green>blue+9&&alpha===255);
  assert.ok(r.crossing?.pose.x>=16&&r.crossing.pose.x<16.06);
  assert.ok(r.crossing.receipt.tick>35&&r.crossing.receipt.tick<60);
  assert.ok(r.seamBand.length>=12);
  for(const row of r.seamBand){
    assert.equal(row.receipt.movements[0].grounded,true);
    assert.equal(row.receipt.movements[0].blocked,false);
    assert.ok(row.pose.y-row.ground>.46&&row.pose.y-row.ground<.54);
  }
  for(const frame of [r.initial,r.crossingFrame,r.final]){
    assert.ok(frame.red>50&&frame.terrainPixels>5000&&frame.draws===3);
  }
  assert.ok(r.crossingFrame.centroid-r.initial.centroid>30);
  assert.ok(r.final.centroid-r.crossingFrame.centroid>30);
  assert.equal(r.finalState.receipt.movements[0].grounded,true);
  assert.ok(r.finalState.pose.x>18&&r.negativeFinal.pose.x>18);
  assert.ok(r.unsupportedControl>50);
  assert.equal(r.negativeFinal.ground,null);
  assert.equal(r.negativeFinal.receipt.movements[0].grounded,false);
  assert.ok(r.finalState.pose.y-r.negativeFinal.pose.y>1.5);
  assert.equal(r.controlFinal.red,0);
  assert.ok(r.controlFinal.terrainPixels>5000);
}
function verifyReplacement(r){
  assert.deepEqual([r.bytes,r.sourceReleased],[30784,0]);
  assert.deepEqual([r.held.id,r.held.tick,r.held.rightSupport],['old',12,null]);
  assert.equal(r.bad,'Terrain replay diverged at tick 1');
  assert.deepEqual(r.afterBad,r.held);
  assert.deepEqual(r.beforeRollback,r.held);
  assert.deepEqual([r.rolledBack,r.again],[true,false]);
  assert.equal(r.advanced.tick,13);
  assert.notDeepEqual(r.advanced.pose,r.held.pose);
  assert.equal(r.stale,'Replacement candidate became stale');
  assert.deepEqual(r.afterStale,r.advanced);
  assert.deepEqual(r.prepared,r.advanced);
  for(const key of ['badSameFrame','rollbackSameFrame','staleSameFrame','prepareSameFrame','historyCapSameFrame'])
    assert.equal(r[key],true,key);
  assert.deepEqual([r.published.id,r.published.tick],['committed',13]);
  assert.deepEqual(r.published.pose,r.advanced.pose);
  assert.equal(r.advanced.rightSupport,null);
  assert.ok(r.published.rightSupport>2);
  assert.deepEqual([r.before.draws,r.before.greenRight,r.publishedFrame.draws],[2,0,3]);
  assert.ok(r.publishedFrame.greenRight>10000);
  assert.deepEqual(r.retiredBeforeDispose,{id:'old',disposed:false,released:0});
  assert.deepEqual(r.retiredAfterDispose,{id:'old',disposed:true,released:2});
  assert.ok(r.crossing?.pose.x>=16&&r.crossing.pose.x<16.06);
  assert.ok(r.crossing.receipt.tick>60&&r.crossing.receipt.tick<85);
  assert.equal(r.crossing.receipt.movements[0].grounded,true);
  assert.equal(r.crossing.receipt.movements[0].blocked,false);
  assert.ok(r.crossing.frame.red>50&&r.crossing.frame.greenRight>10000);
  assert.ok(r.crossing.frame.centroid-r.publishedFrame.centroid>80);
  assert.ok(r.finalFrame.centroid-r.crossing.frame.centroid>80);
  assert.deepEqual([r.final.tick,r.controlFinal.tick],[138,138]);
  assert.ok(r.final.pose.x>18&&r.controlFinal.pose.x>18);
  assert.equal(r.end.receipt.movements[0].grounded,true);
  assert.ok(r.final.pose.y-r.controlFinal.pose.y>1.5&&r.unsupported>50);
  assert.equal(r.controlFinal.rightSupport,null);
  assert.equal(r.afterHistoryCap,'Terrain replay history unavailable');
  assert.equal(r.historyLength,128);
  assert.deepEqual(r.cleanup,[['old',2],['bad',2],['rolled-back',3],['stale',3],['committed',3],['control',2]]
    .map(([id,released])=>({id,released,disposed:true})));
}
function verifyBrush(r){
  assert.equal(r.stagedSameFrame,true);
  assert.deepEqual(r.beforeRays,r.stagedRays);
  assert.deepEqual(r.sourceReleased,[0,0]);
  assert.deepEqual([r.disposedAfterCommit,r.disposed],[2,4]);
  for(const sample of [...r.beforeRays,...r.afterRays]){
    assert.ok(Number.isFinite(sample.visual)&&Number.isFinite(sample.physical),JSON.stringify(r));
    assert.ok(Math.abs(sample.visual-sample.physical)<1e-5,JSON.stringify(sample));
  }
  assert.equal(r.afterRays[0].visual-r.beforeRays[0].visual,1.25);
  for(const i of [1,2])assert.ok(r.afterRays[i].visual-r.beforeRays[i].visual>.85);
  assert.deepEqual(r.afterRays[3],r.beforeRays[3]);
  assert.ok(r.pixelsChanged>100);
}
function verifyLod(r){
  assert.equal(r.sourceReleased,true);
  assert.equal(r.verticesRetained,true);
  assert.equal(r.geometry.length,2);
  for(const g of r.geometry){
    assert.equal(g.probes,441);
    assert.ok(g.measured>0&&g.measured<=g.bound+1e-8);
    assert.deepEqual([g.vertexBytes,g.fineIndexBytes,g.coarseIndexBytes],[9248,6144,2592]);
  }
  assert.ok(r.geometry[0].bound>r.geometry[1].bound*10);
  assert.deepEqual(r.flyover.map(row=>row.choice),[[0,0],[0,1],[0,1],[0,0],[0,1]]);
  assert.deepEqual(r.flyover.map(row=>row.lod.triangles),[1024,728,728,1024,728]);
  for(const row of r.flyover){
    assert.equal(row.holes,0);
    assert.ok(row.terrainPixels>50000);
    assert.equal(row.full.triangles,1024);
    assert.deepEqual([row.full.draws,row.lod.draws],[2,2]);
    for(const frame of [row.full,row.lod])
      assert.ok(Number.isFinite(frame.drawSubmissionMs)&&frame.drawSubmissionMs>=0);
  }
}
function verifyLodIso(r){
  verifyLod(r);
  assert.equal(r.unmounted,true);
  for(const [i,y] of r.collider[0].visual.entries()) {
    assert.ok(Number.isFinite(y)&&Number.isFinite(r.collider[0].fixed[i]),JSON.stringify(r.collider[0]));
    assert.ok(Math.abs(y-r.collider[0].fixed[i])<1e-4);
  }
  for(const sample of r.collider.slice(1))assert.deepEqual(sample.fixed,r.collider[0].fixed);
  for(const row of r.flyover)for(const mode of ['full','lod']){
    const result=row.iso[mode];
    assert.equal(result.triangles,row[mode].triangles);
    assert.ok(result.lit>50000);
    // Compare classification, not exact colors/depth; allow small raster edge differences.
    assert.ok(result.missing+result.extra+result.differentTile<=64,JSON.stringify(row));
    assert.deepEqual(result.picks,[[1,1],[2,2]]);
  }
}
async function main(){
  assert.ok(['union','contact','replacement','brush','lod','lod-iso'].includes(mode),'Unsupported terrain witness');
  const wasmBytes=await readFile(wasm); // Pin this local artifact for all requests in the run.
  const sha256=createHash('sha256').update(wasmBytes).digest('hex');
  const leptosPath='/build/leptos/scene_bg.wasm';
  const leptosBytes=mode==='lod-iso'?await readFile(resolve(root,'.'+leptosPath)):null;
  const leptosSha256=leptosBytes?createHash('sha256').update(leptosBytes).digest('hex'):undefined;
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    try{
      if(req.method!=='GET'||!files.test(pathname)||pathname.includes('..'))throw new Error('not served');
      const path=pathname==='/terrain.wasm'?wasm:
        pathname==='/rapier.mjs'?rapier:pathname.startsWith('/engine/')?resolve(engine,pathname.slice(8)):
        pathname.startsWith('/node_modules/three/')?resolve(three,pathname.slice('/node_modules/three/'.length)):
          resolve(root,'.'+pathname);
      const body=pathname==='/terrain.wasm'?wasmBytes:pathname===leptosPath?leptosBytes:await readFile(path);
      if(!body)throw new Error('not served in this mode');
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
    const blocked=[],errors=[],wasmStatuses=[],leptosStatuses=[];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||!files.test(url.pathname)){blocked.push(url.href);return route.abort();}
      return route.continue();
    });
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    page.on('response',response=>{
      if(response.url()===origin+'/terrain.wasm')wasmStatuses.push(response.status());
      if(response.url()===origin+leptosPath)leptosStatuses.push(response.status());
    });
    await page.goto(origin+'/examples/terrain-union/'+(mode==='union'?'index':mode==='lod-iso'?'lod':mode)+'.html?manual'+(mode==='lod-iso'?'&leptos':''));
    await page.waitForFunction(witness=>window[witness],witness,{timeout:8000});
    const result=await page.evaluate(async witness=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Terrain witness timed out')),30000);});
        return await Promise.race([window[witness].run(),deadline]);
      }finally{clearTimeout(timer);}
    },witness);
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    assert.deepEqual(wasmStatuses,mode==='brush'?[200,200]:[200]);
    assert.deepEqual(leptosStatuses,mode==='lod-iso'?[200]:[]);
    ({union:verify,contact:verifyContact,replacement:verifyReplacement,brush:verifyBrush,lod:verifyLod,'lod-iso':verifyLodIso})[mode](result);
    console.log(JSON.stringify({version:browser.version(),wasm,sha256,three,...(mode==='union'?{}:{engine,rapier}),wasmStatuses,...(leptosBytes?{leptosStatuses,leptosSha256}:{}),...result},null,2));
    console.log({union:'Terrain that is dug and joined: OK',contact:'Terrain under a body: OK',replacement:'Terrain replaced in one tick: OK',brush:'Terrain under a brush: OK',lod:'Terrain by levels: OK','lod-iso':'Terrain by levels, in Leptos: OK'}[mode]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
