const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,dirname}=require('node:path');
const root=dirname(__dirname);
const paths=/^\/(?:examples\/world-conformance\/(?:index\.html|trace\.mjs)|examples\/world-clearance\/trace\.mjs|src\/[a-z-]+\.js|node_modules\/@dimforge\/rapier3d-compat\/dist\/rapier\.mjs)$/i;

async function main(){
  const {createWorld}=await import('@this-rs/3d/world');
  const {firstDifference,makeTrace}=await import('../examples/world-conformance/trace.mjs');
  const direct=await makeTrace(createWorld);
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
    assert.deepEqual(errors,[]);
    assert.deepEqual(forbidden,[]);
    console.log(JSON.stringify({node:process.version,chrome:browser.version(),
      ticks:direct.frames.length,clearance:{ticks:clearance.frames.length,route:clearance.selected,
        minimumSampledClearanceM:clearance.minimumClearance,checkpointTick:clearance.checkpointTick,firstDifference:null},compared:['Node','Chrome','Chrome restored at 0 and 80'],firstDifference:null}));
  }finally{await browser?.close();server.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
