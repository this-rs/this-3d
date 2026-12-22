const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-resident-scale\/[\w.-]+|examples\/asset-first-visible\/fixture\.mjs|examples\/asset-witness\/banner\.mjs|examples\/textured-rig-lifetime\/checker\.mjs|examples\/loaded-glb-profile\/(?:rig|models)\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const backend=process.env.GL_BACKEND??'software';
async function run(browser,origin){
  const page=await browser.newPage({viewport:{width:820,height:620},serviceWorkers:'block'});
  try{
    await page.addInitScript(()=>{
      // Test-only observations of native image decoding, not decoder mocks.
      const native=window.createImageBitmap,create=URL.createObjectURL,revoke=URL.revokeObjectURL;
      const live=new Set(),images=[];
      let created=0,revoked=0;
      URL.createObjectURL=function(value){
        const url=create.call(URL,value);live.add(url);created++;return url;
      };
      URL.revokeObjectURL=function(url){
        revoke.call(URL,url);if(live.delete(url))revoked++;
      };
      if(typeof native==='function')window.createImageBitmap=async function(...args){
        const image=await native.apply(window,args);
        images.push({image,width:image.width,height:image.height});
        return image;
      };
      window.residentAudit=()=>({
        bitmaps:typeof native==='function'?images.map(({image,...data})=>({...data,closed:image.width===0&&image.height===0})):null,
        blobs:{created,revoked,live:live.size},
      });
    });
    let sealed=false;
    const external=[],postBootstrap=[],errors=[];
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(sealed||url.origin!==origin||!files.test(url.pathname)){external.push(url.href);return route.abort();}
      return route.continue();
    });
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    cdp.on('Network.requestWillBeSent',({request})=>{if(sealed)postBootstrap.push(request.url);});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.goto(origin+'/examples/asset-resident-scale/index.html?manual');
    await page.waitForFunction(()=>window.assetResidentScale,null,{timeout:8000});
    await page.evaluate(()=>window.assetResidentScale.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('Resident scale witness timed out')),120000);});
        return await Promise.race([window.assetResidentScale.run(()=>window.residentAudit()),deadline]);
      }finally{clearTimeout(timer);}
    });
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    assert.equal(postBootstrap.length,8);
    assert.ok(postBootstrap.every(url=>url.startsWith('blob:'+origin+'/')));
    return {...result,postBootstrapBlobRequests:postBootstrap.length,externalRequests:external.length};
  }finally{await page.close();}
}
function verify(result){
  const {one,ceiling,workload,footprint,blank,dual,refused,freed,staged,bothVisible,handedOff,end}=result;
  assert.deepEqual(one,footprint);
  assert.equal(workload.instances,16);
  assert.equal(workload.approvedIds.length,6);
  assert.deepEqual([workload.triangles,result.skinned,result.staticMeshes],[51208,8,16]);
  const zero={views:0,geometryBufferBytes:0,materials:0,textures:0,sourceTexels:0};
  const solo={views:1,...one},pair={views:2,...ceiling};
  assert.deepEqual([blank.resident,dual.resident,refused.resident,freed.resident,
    staged.resident,bothVisible.resident,handedOff.resident,end.resident],[zero,pair,pair,solo,pair,pair,solo,zero]);
  assert.deepEqual(result.rejection,{name:'RangeError',message:
    `Resident assembly exceeds geometryBufferBytes: ${3*one.geometryBufferBytes} > ${ceiling.geometryBufferBytes}`});
  assert.deepEqual(refused.primary,dual.primary);assert.deepEqual(refused.auxiliary,dual.auxiliary);
  assert.deepEqual(staged.primary,dual.primary);assert.deepEqual(staged.auxiliary,freed.auxiliary);
  assert.deepEqual(bothVisible.primary,dual.primary);assert.equal(result.preservedPrimary,true);
  assert.deepEqual(handedOff.auxiliary,bothVisible.auxiliary);
  const drawn=[dual.primary,dual.auxiliary,bothVisible.auxiliary];
  for(const p of drawn){
    assert.deepEqual([p.calls,p.triangles,p.geometries],[24,51208,24]);
    assert.ok(p.textures>=8&&p.static.nonBackground>1000);
  }
  for(const off of [blank.primary,blank.auxiliary,freed.auxiliary,staged.auxiliary,handedOff.primary,end.primary,end.auxiliary]){
    assert.deepEqual([off.calls,off.triangles,off.geometries],[0,0,0]);
    assert.equal(off.left.nonBackground+off.right.nonBackground+off.static.nonBackground,0);
  }
  // Internal renderer caches may remain warmed; compare disposal with each context's warmed baseline.
  assert.ok(drawn[0].textures>end.primary.textures&&drawn[2].textures>end.auxiliary.textures);
  assert.equal(end.auxiliary.textures,freed.auxiliary.textures);
  const warm=region=>region.red+region.amber;
  assert.ok(dual.primary.left.red>500&&dual.primary.left.amber>500);
  assert.ok(dual.auxiliary.left.red>500&&dual.auxiliary.left.amber>500);
  assert.equal(warm(dual.auxiliary.right),0);
  assert.equal(warm(bothVisible.auxiliary.left),0);
  assert.ok(bothVisible.auxiliary.right.red>500&&bothVisible.auxiliary.right.amber>500);
  assert.equal(warm(result.masked.right),0);
  assert.notDeepEqual(result.poseAfter,result.poseBefore);
  assert.notEqual(result.animated.right.digest,bothVisible.auxiliary.right.digest);
  assert.equal(result.animated.static.digest,bothVisible.auxiliary.static.digest);
  const groups=[[blank,[]],[dual,[true,true]],[refused,[true,true,false]],
    [freed,[true,false,false]],[staged,[true,false,false,true]],[bothVisible,[true,false,false,true]],
    [handedOff,[false,false,false,true]],[end,[false,false,false,false]]];
  for(const [phase,open] of groups){
    // An assembly decodes two pictures, the one of its cloths and the one of its banners.
    assert.deepEqual(phase.audit.blobs,{created:2*open.length,revoked:2*open.length,live:0});
    assert.deepEqual(phase.audit.bitmaps.map(x=>!x.closed),open.flatMap(live=>Array(2).fill(live)));
    for(let i=0;i<open.length;i++){
      const group=phase.audit.bitmaps.slice(i*2,(i+1)*2);
      assert.equal(group.filter(b=>b.width===128&&b.height===128).length,1);
      assert.equal(group.filter(b=>b.width===2&&b.height===2).length,1);
    }
    phase.audit={...phase.audit,bitmaps:{decoded:2*open.length,open:2*open.filter(Boolean).length}};
  }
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
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--no-proxy-server',...(backend==='software'?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
    const origin='http://127.0.0.1:'+server.address().port;
    const result=await run(browser,origin);
    verify(result);
    console.log(JSON.stringify({version:browser.version(),backend,...result},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
