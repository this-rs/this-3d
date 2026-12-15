const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const sourceRoot=resolve(process.env.PICK_SOURCE_ROOT??resolve(root,'src'));
const threeRoot=resolve(process.env.PICK_THREE_ROOT??resolve(root,'node_modules/three'));
const files=/^\/(?:examples\/instance-picking\/[\w.-]+|src\/[\w.-]+\.js|node_modules\/three\/(?:build\/[\w.-]+|examples\/jsm\/(?:[\w-]+\/)*[\w.-]+)\.js)$/;
function check(phases){
  const [unbatched,packed,unloaded,reloaded,unregistered]=phases;
  const ids=p=>p.clicks.map(c=>c.hit?.id??null);
  const slots=p=>p.clicks.map(c=>c.hit?.instanceId??null);
  const all=['amber','gold','blue','cyan'];
  for(const p of [unbatched,packed,reloaded])assert.deepEqual(ids(p),all);
  assert.deepEqual(ids(unloaded),[null,null,'blue','cyan']);
  assert.deepEqual(ids(unregistered),[null,'gold','blue','cyan']);
  assert.deepEqual(slots(unbatched),[null,null,null,null]);
  assert.deepEqual(slots(packed),[0,1,1,0]);
  assert.deepEqual(slots(reloaded),[1,0,1,0]);
  assert.deepEqual(packed.clicks.map(c=>c.legacy?.id),['west-batch','west-batch','east-batch','east-batch']);
  assert.deepEqual(unloaded.clicks.map(c=>c.legacy?.id??null),['amber','gold',null,null]);
  assert.equal(reloaded.obsoleteRelease,false);
  assert.equal(unregistered.released,true);
  assert.deepEqual(phases.map(p=>p.calls),[4,2,1,2,2]);
  assert.deepEqual(unbatched.colors,packed.colors);
  assert.deepEqual(packed.colors,reloaded.colors);
  assert.deepEqual(reloaded.colors,unregistered.colors);
  assert.deepEqual(unloaded.colors,[[16,24,39,255],[16,24,39,255],...unbatched.colors.slice(2)]);
  assert.notDeepEqual(unbatched.colors[0],unloaded.colors[0]);
  assert.ok(phases.every(p=>p.clicks.length===4&&p.clicks.every(c=>c.trusted)));
}
async function main(){
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    try{
      if(req.method!=='GET'||!files.test(pathname)||pathname.includes('..'))throw new Error('not served');
      const path=pathname.startsWith('/src/')?resolve(sourceRoot,pathname.slice(5)):
        pathname.startsWith('/node_modules/three/')?resolve(threeRoot,pathname.slice('/node_modules/three/'.length)):
          resolve(root,'.'+pathname);
      const body=await readFile(path);
      res.writeHead(200,{'Content-Type':extname(path)==='.html'?'text/html':'text/javascript',
        'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'"});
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
    const blocked=[],errors=[];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||!files.test(url.pathname)){blocked.push(url.href);return route.abort();}
      return route.continue();
    });
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.goto(origin+'/examples/instance-picking/index.html');
    await page.waitForFunction(()=>window.instancePicking,null,{timeout:8000}).catch(cause=>{
      throw new Error('Picking witness did not start: '+JSON.stringify({blocked,errors}),{cause});
    });
    const phases=[];
    for(const name of ['unbatched','packed','unloaded','reloaded','unregistered']){
      const phase=await page.evaluate(name=>window.instancePicking.phase(name),name);
      for(const [x,y] of phase.points)await page.mouse.click(x,y);
      phases.push({name,...phase,clicks:await page.evaluate(()=>window.instancePicking.clicks())});
    }
    await page.evaluate(()=>window.instancePicking.dispose());
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    check(phases);
    console.log(JSON.stringify({version:browser.version(),sourceRoot,phases},null,2));
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
