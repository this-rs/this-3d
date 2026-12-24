const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,dirname}=require('node:path');
const root=dirname(__dirname);
const paths=/^\/(?:examples\/(?:world-conformance|spatial-browser-contract)\/(?:index\.html|trace\.mjs)|node_modules\/three\/build\/three\.(?:module|core)\.js|node_modules\/three\/examples\/jsm\/(?:[\w-]+\/)*[\w.-]+\.js|examples\/world-clearance\/trace\.mjs|src\/(?:[a-z-]+|scene-v2)\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/rapier\.mjs)$/i;

async function main(){
  const {createWorld}=await import('@this-rs/3d/world');
  const {firstDifference,makeTrace}=await import('../examples/world-conformance/trace.mjs');
  const direct=await makeTrace(createWorld);
  const {buildSceneV2}=await import('@this-rs/3d/scene-v2');
  const {pickSceneObject}=await import('@this-rs/3d/three');
  const {makeSpatialTrace,phases,pointerAt,viewport}=await import('../examples/spatial-browser-contract/trace.mjs');
  const spatial=await makeSpatialTrace({createWorld,buildSceneV2,pickSceneObject});
  const {firstClearanceDifference,makeClearanceTrace}=await import('../examples/world-clearance/trace.mjs');
  const clearance=await makeClearanceTrace(createWorld);
  assert.equal(clearance.pass,true,'Node clearance route did not reach safely');
  const server=createServer(async (req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    try{
      if(req.method!=='GET'||!paths.test(path))throw new Error('not served');
      const body=await readFile(resolve(root,'.'+path));
      res.writeHead(200,{'Content-Type':path.endsWith('.html')?'text/html':'text/javascript'});
      res.end(body);
    }catch{res.writeHead(404).end();}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--no-proxy-server']});
    const page=await browser.newPage({serviceWorkers:'block'}),forbidden=[],errors=[];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin&&paths.test(url.pathname))return route.continue();
      forbidden.push(url.href);return route.abort();
    });
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto(origin+'/examples/world-conformance/index.html');
    await page.waitForFunction(()=>typeof window.runWorldTrace==='function',null,{timeout:8000});
    const [fresh,restored]=await page.evaluate(()=>Promise.all([
      window.runWorldTrace({}),window.runWorldTrace({restoreAt:[0,80]}),
    ]));
    for(const [label,trace] of [['fresh Chrome',fresh],['restored Chrome',restored]]){
      const diff=firstDifference(direct,trace);
      assert.equal(diff,null,label+' diverged: '+JSON.stringify(diff));
    }
    const [browserClearance,replayClearance]=await page.evaluate(opts=>Promise.all([
      window.runWorldClearance({}),window.runWorldClearance(opts),
    ]),{restoreAt:[clearance.checkpointTick],fromReceipts:clearance.frames.map(frame=>frame.receipt)});
    for(const [label,trace] of [['fresh Chrome clearance',browserClearance],['restored Chrome receipt playback',replayClearance]]){
      const diff=firstClearanceDifference(clearance,trace);
      assert.equal(diff,null,label+' diverged: '+JSON.stringify(diff));
    }
    const spatialPage=page;
    await spatialPage.goto(origin+'/examples/spatial-browser-contract/index.html');
    await spatialPage.waitForFunction(()=>typeof window.startSpatialWitness==='function',null,{timeout:8000}).catch(error=>{throw new Error('Spatial witness did not initialize: '+JSON.stringify({errors,forbidden}),{cause:error});});
    assert.deepEqual(await spatialPage.locator('#viewport').boundingBox(),
      {x:viewport.left,y:viewport.top,width:viewport.width,height:viewport.height});
    for(const restoreAt of [[],[4,8]]){
      await spatialPage.evaluate(restoreAt=>window.startSpatialWitness({restoreAt}),restoreAt);
      const trace=[];
      for(const {tick,points} of phases){
        const position=await spatialPage.evaluate(tick=>window.stepSpatialWitness(tick),tick);
        for(const target of points){
          const {clientX,clientY}=pointerAt(target);
          await spatialPage.mouse.click(clientX,clientY);
        }
        const clicks=await spatialPage.evaluate(()=>window.spatialClicks());
        assert.equal(clicks.length,points.length);
        for(const {trusted} of clicks)assert.equal(trusted,true,'expected browser-delivered pointerdown');
        trace.push({position,probes:clicks.map(({probe})=>probe)});
      }
      assert.deepEqual(trace,spatial,'browser pointer witness at restore ticks '+restoreAt);
      await spatialPage.evaluate(()=>window.disposeSpatialWitness());
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(forbidden,[]);
    console.log(JSON.stringify({node:process.version,chrome:browser.version(),
      ticks:direct.frames.length,spatial:{samples:phases.length*phases[0].points.length,firstDifference:null},clearance:{ticks:clearance.frames.length,route:clearance.selected,
        minimumSampledClearanceM:clearance.minimumClearance,checkpointTick:clearance.checkpointTick,firstDifference:null},compared:['Node','Chrome','Chrome restored at 0 and 80'],firstDifference:null}));
    console.log('World in Node and in Chrome, restored on the way: OK');
  }finally{await browser?.close();server.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
