const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve,extname}=require('node:path');
const root=resolve(__dirname,'..');
const files=/^\/(?:examples\/asset-first-visible\/[\w.-]+|examples\/asset-witness\/banner\.mjs|examples\/textured-rig-lifetime\/checker\.mjs|examples\/loaded-glb-profile\/(?:rig|models)\.mjs|src\/[\w-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/;
const repeats=Number(process.env.REPEATS??6),backend=process.env.GL_BACKEND??'software';
function summary(values){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  const at=p=>Number(sorted[Math.ceil(sorted.length*p)-1].toFixed(3));
  return {samples:values.length,p50:at(.5),p95:at(.95)};
}
async function pair(browser,origin){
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
        const start=performance.now(),image=await native.apply(window,args);
        images.push({image,width:image.width,height:image.height,decodeMs:Number((performance.now()-start).toFixed(3))});
        return image;
      };
      window.firstVisibleAudit=()=>({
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
    await page.goto(origin+'/examples/asset-first-visible/index.html?manual');
    await page.waitForFunction(()=>window.assetFirstVisible,null,{timeout:8000});
    await page.evaluate(()=>window.assetFirstVisible.prepareModules().then(()=>undefined));
    sealed=true;
    const result=await page.evaluate(async()=>{
      let timer;
      try{
        const deadline=new Promise((_,fail)=>{timer=setTimeout(()=>fail(new Error('First-visible pair timed out')),120000);});
        return await Promise.race([window.assetFirstVisible.run(()=>window.firstVisibleAudit()),deadline]);
      }finally{clearTimeout(timer);}
    });
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    const {workload,ceiling,passes}=result;
    assert.equal(workload.instances,16);
    assert.equal(workload.approvedIds.length,6);
    assert.equal(workload.triangles,51208);
    assert.equal(workload.pngDecodes,8);
    for(const key of ['instances','decodedBytes','texturePixels'])assert.ok(workload[key]<=ceiling[key]);
    assert.equal(postBootstrap.length,2*workload.pngDecodes);
    assert.ok(postBootstrap.every(url=>url.startsWith('blob:'+origin+'/')));
    assert.deepEqual(passes.map(p=>p.kind),['cold','reload']);
    for(const [i,p] of passes.entries()){
      assert.deepEqual(p.blank,{red:0,amber:0});
      assert.deepEqual(p.afterBlank,{red:0,amber:0});
      assert.deepEqual(p.withoutProbeCloth,{red:0,amber:0},'the loaded cloth owns the qualifying pixels');
      assert.ok(p.pixels.red>50&&p.pixels.amber>50&&p.attempt>=1&&p.attempt<=4);
      assert.equal(p.render.triangles,workload.triangles);
      assert.equal(p.render.calls,24);
      assert.equal(p.resources.skinnedMeshes,8);
      assert.equal(p.resources.staticMeshes,16);
      assert.ok(p.resources.cpuGeometryBytes>0&&p.resources.cpuGeometryBytes<=ceiling.cpuGeometryBytes);
      assert.deepEqual(p.after,{geometries:0,textures:p.after.textures,calls:0,triangles:0});
      assert.ok(p.render.geometries>p.after.geometries&&p.render.textures>p.after.textures);
      for(const field of ['decodeAndBuildMs','waitFromBuildMs','drawSubmissionMs','pixelReadbackMs','firstVisibleMs'])
        assert.ok(Number.isFinite(p[field])&&p[field]>=0,field);
      assert.ok(p.firstVisibleMs>=p.decodeAndBuildMs);
      const total=(i+1)*workload.pngDecodes;
      assert.deepEqual(p.afterDispose.blobs,{created:total,revoked:total,live:0});
      const bitmaps=p.afterVisible.bitmaps?.slice(i*workload.pngDecodes)??null;
      if(bitmaps){
        assert.equal(bitmaps.length,workload.pngDecodes);
        assert.equal(bitmaps.filter(b=>b.width===128&&b.height===128).length,4);
        assert.equal(bitmaps.filter(b=>b.width===2&&b.height===2).length,4);
        assert.ok(bitmaps.every(b=>!b.closed&&Number.isFinite(b.decodeMs)&&b.decodeMs>=0));
        assert.ok(p.afterDispose.bitmaps.every(b=>b.closed));
      }
      p.decodeSamples=bitmaps?.map(b=>({side:b.width,ms:b.decodeMs}))??[];
      p.imageDecodeMs=summary(p.decodeSamples.map(b=>b.ms));
      // The report uses scoped scalar data, not retained pixel arrays or image objects.
      delete p.before;delete p.afterVisible;delete p.afterDispose;
    }
    const [cold,reload]=passes;
    assert.notEqual(cold.resources.controlGeometryId,reload.resources.controlGeometryId);
    assert.notEqual(cold.resources.controlTextureId,reload.resources.controlTextureId);
    assert.deepEqual(reload.after,cold.after,'reload must return to the warmed renderer baseline');
    return {...result,postBootstrapBlobRequests:postBootstrap.length,externalRequests:external.length};
  }finally{await page.close();}
}
async function main(){
  assert.ok(Number.isInteger(repeats)&&repeats>=3&&repeats<=12,'REPEATS must be 3–12');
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
    const origin='http://127.0.0.1:'+server.address().port,pairs=[];
    for(let i=0;i<repeats;i++)pairs.push(await pair(browser,origin));
    const metrics=['decodeAndBuildMs','waitFromBuildMs','drawSubmissionMs','pixelReadbackMs','firstVisibleMs'];
    const phases=['cold','reload'];
    const timings=Object.fromEntries(phases.map((kind,i)=>{
      const decoded=pairs.flatMap(pair=>pair.passes[i].decodeSamples);
      return [kind,{...Object.fromEntries(metrics.map(metric=>[metric,summary(pairs.map(p=>p.passes[i][metric]))])),
        imageDecodeMs:Object.fromEntries([2,128].map(side=>[side+'x'+side,
          summary(decoded.filter(d=>d.side===side).map(d=>d.ms))]))}];
    }));
    const pairedReloadMinusColdMs=summary(pairs.map(p=>p.passes[1].firstVisibleMs-p.passes[0].firstVisibleMs));
    for(const pair of pairs)for(const p of pair.passes)delete p.decodeSamples;
    console.log(JSON.stringify({version:browser.version(),backend,repeats,renderer:pairs[0].renderer,
      workload:pairs[0].workload,timings,pairedReloadMinusColdMs,
      fixtureMs:summary(pairs.map(p=>p.fixtureMs)),admissionMs:summary(pairs.map(p=>p.admissionMs)),
      imageDecoder:'native ImageBitmap promise elapsed; null if not observed',pairs},null,2));
  }finally{await browser?.close();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
