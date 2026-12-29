// From the repository root, after bash wasm/build.sh --planet.
// With --gpu, measure the delivered player on a machine with a WebGL GPU.
// Add --tour=plage or any close-up ID registered in gpu-tour.js
// for two five-second sweeps at the same viewport.
// Without it, exercise the refusal paths even in a CPU-only CI worker.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';
import {buildName} from './version.js';
import {tourRoute} from './gpu-tour.js';

const subject=process.argv.find(arg=>arg.startsWith('--tour='))?.slice(7);
const hash=subject===undefined?'#mesure':'#mesure-'+subject;
const tour=tourRoute(hash);
assert.ok(tour,'Unknown GPU tour '+hash);
const html=buildDescent(undefined,{gpuOnly:true});
const previewOrigin='https://preview.test';
async function checkConnections(page,preview){
  const path='/cdn-cgi/challenge-platform/probe';
  const probes=[...new Set([
    previewOrigin+path,
    new URL(path,page.url()).href,
    previewOrigin+'/cdn-cgi/challenge-platform-extra/probe',
    previewOrigin+'/nadir-frame',
    'https://other.test'+path,
  ])];
  // Fulfil even the forbidden probes if they reach routing. Offline mode
  // and CORS must not turn a missing CSP restriction into a passing test.
  const reached=[],http=/^https?:\/\//;
  const intercept=route=>{
    const request=route.request();
    reached.push([request.method(),request.url()]);
    return route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
  };
  await page.route(http,intercept);
  const statuses=await page.evaluate(async urls=>{
    const results=[];
    for(const url of urls){
      try{results.push((await fetch(url,{method:'POST',body:'probe'})).status);}
      catch{results.push(null);}
    }
    return results;
  },probes);
  await page.unroute(http,intercept);
  assert.deepEqual(statuses,probes.map((_,i)=>preview&&i===0?204:null));
  assert.deepEqual(reached,preview?[['POST',previewOrigin+path]]:[]);
}
const gpu=process.argv.includes('--gpu');
const modes=gpu?[['--enable-gpu']]:[
  ['--disable-webgl'],
  ['--disable-gpu','--disable-software-rasterizer'],
  ['--use-angle=swiftshader','--enable-unsafe-swiftshader'],
];
for(const args of modes){
  const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
    args:[...args,'--disable-dev-shm-usage']});
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1920,height:1080}});
    const url='http://127.0.0.1/nadir-gpu.html';
    const requests=[],errors=[];
    const original={antialias:true,alpha:false,stencil:true,powerPreference:'high-performance'};
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',req=>{if(/^https?:/.test(req.url()))requests.push(req.url());});
    await page.route(url,route=>route.fulfill({body:html,contentType:'text/html; charset=utf-8'}));
    if(!gpu)await page.addInitScript(()=>{
      window.contextAttempts=[];
      if(location.hash==='#delayed'){
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
      }
      const get=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(...args){
        if(args[0]==='webgl2'){
          window.contextAttempts.push(args[1]??null);
          if(location.hash==='#blocked'||(location.hash==='#delayed'&&window.contextAttempts.length===1)){
            this.dispatchEvent(new WebGLContextEvent('webglcontextcreationerror',{
              statusMessage:'GL_VENDOR = Disabled, GL_RENDERER = Disabled, Sandboxed = yes, ErrorMessage = BindToCurrentSequence failed: .'
            }));
            return null;
          }
        }
        const gl=get.apply(this,args);
        if(gl&&args[0]==='webgl2'&&location.hash==='#loss'&&window.contextAttempts.length===1){
          const ext=gl.getExtension('WEBGL_lose_context');
          this.addEventListener('webglcontextlost',()=>setTimeout(()=>ext.restoreContext(),100),{once:true});
          this.addEventListener('webglcontextrestored',()=>{window.didRestore=true;},{once:true});
          ext.loseContext();
        }
        return gl;
      };
    });
    await page.goto(url+hash);
    await page.locator('#status.replay, #gpu-tour table:visible, #gpu-tour[data-state=unavailable]').waitFor({timeout:180000});
    assert.equal(await page.getAttribute('canvas','data-terrain'),'rust-wasm');
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[url]);
    assert.equal(await page.locator('video,#free-flight').count(),0);
    if(gpu){
      assert.ok(await page.locator('#status').isHidden(),await page.locator('#status').innerText());
      assert.notEqual(await page.getAttribute('#gpu-tour','data-state'),'unavailable',await page.locator('#gpu-tour').innerText());
      const rows=page.locator('#gpu-tour tbody tr');
      assert.deepEqual(await rows.locator('td:first-child').allTextContents(),tour.phases);
      if(tour.scene)assert.ok((await page.locator('#gpu-tour').innerText()).includes(tour.scene));
      assert.ok(!(await rows.allTextContents()).some(row=>row.includes('—')));
      console.log(await page.locator('#gpu-tour').innerText());
    }else{
      const heading=await page.locator('#status h1').textContent();
      const report=await page.locator('#status pre').textContent();
      if(args[0].startsWith('--disable')){
        assert.equal(heading,'Nadir · WebGL 2 indisponible');
        assert.doesNotMatch(await page.locator('#status').innerText(),/GPU local requis/);
        assert.match(report,/WebGL 2 standard · (indisponible|désactivé par le navigateur)/);
        assert.match(report,/WebGL 2 avec les réglages de Nadir · refusé/);
        if(/GL_(?:VENDOR|RENDERER)\s*=\s*Disabled/i.test(report))
          assert.match(await page.locator('#render-state').innerText(),/rendu graphique est désactivé/);
      }else{
        assert.equal(heading,'Nadir · Rendu logiciel détecté');
        assert.match(report,/SwiftShader/i);
      }
      assert.ok(await page.getByText('Copier le diagnostic',{exact:true}).isVisible());
      assert.deepEqual(await page.evaluate(()=>window.contextAttempts[0]),original);
      console.log(args[0],'refused with no network fallback');
    }
    if(args===modes[0]){
      await checkConnections(page,false);
      const preview=buildDescent(undefined,{gpuOnly:true,previewOrigin});
      const location=previewOrigin+'/release/';
      const scene='?heure=12&jour=80&meteo=96480&loupe=grele';
      const previewURL=location+'nadir-19c271aa.html'+scene;
      await page.route(previewURL,route=>route.fulfill({body:preview,contentType:'text/html; charset=utf-8'}));
      requests.length=0;
      await page.goto(previewURL+'#monde');
      assert.equal(await page.title(),buildName+' · 19c271aa · this-3d');
      await page.waitForFunction(()=>document.querySelector('#status')?.hidden||
        document.querySelector('#status.replay'),null,{timeout:180000});
      assert.equal(await page.getAttribute('canvas','data-terrain'),'rust-wasm');
      assert.deepEqual(errors,[]);
      assert.deepEqual(requests,[previewURL]);
      if(!gpu){
        assert.equal(await page.locator('.device-links a[download]').getAttribute('href'),location+'nadir-gpu-19c271aa.zip');
        assert.equal(await page.locator('.device-links a[target="_blank"]').getAttribute('href'),previewURL+'#monde');
      }
      await checkConnections(page,true);
      if(!gpu){
        const shared=location+'nadir-vol37-19c271aa.html';
        await page.route(shared,route=>route.fulfill({body:preview,contentType:'text/html; charset=utf-8'}));
        await page.goto(shared+'#mesure-ilot');
        assert.equal(await page.title(),buildName+' · 19c271aa · this-3d');
        const link=page.locator('.device-links a[download]');
        await link.waitFor();
        assert.equal(await link.getAttribute('href'),location+'nadir-gpu.zip?v=19c271aa');
      }
      console.log('The hosted preview permits the platform check, the offline file blocks connections');
    }
    if(!gpu){
      requests.length=0;
      // Keep the standalone control independent of the application. Check the
      // exact browser requests, including the absence of attributes on #1.
      const probeURL='http://127.0.0.1/compare-context.html';
      const body=readFileSync(new URL('./compare-context.html',import.meta.url));
      await page.route(probeURL,route=>route.fulfill({body,contentType:'text/html; charset=utf-8'}));
      await page.goto(probeURL);
      assert.deepEqual(await page.evaluate(()=>window.contextAttempts),
        [null,original,{...original,failIfMajorPerformanceCaveat:true}]);
      const labels=await page.locator('article strong').allTextContents();
      assert.equal(labels.length,3);
      if(args[0].startsWith('--disable'))assert.deepEqual(labels,Array(3).fill('Refusé'));
      else assert.equal(labels[1],'Rendu logiciel');
      assert.deepEqual(errors,[]);
      assert.deepEqual(requests,[probeURL]);
      console.log('Independent comparison',labels);
      if(args[0]==='--use-angle=swiftshader'){
        // Simulate only the initial refusal. The next getContext must reach
        // Chromium itself and still reject this runner's software adapter.
        await page.goto(url+'#delayed');
        await page.waitForSelector('canvas[data-terrain]',{state:'attached'});
        assert.deepEqual(await page.evaluate(()=>window.contextAttempts),[]);
        await page.evaluate(()=>{
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(()=>window.contextAttempts.length>0);
        assert.deepEqual(await page.evaluate(()=>window.contextAttempts),[original]);
        await page.waitForSelector('#status.replay');
        assert.deepEqual(await page.evaluate(()=>window.contextAttempts),[original,original]);
        assert.match(await page.locator('#status pre').textContent(),/SwiftShader/i);
        await page.goto('about:blank');
        await page.goto(url+'#blocked');
        await page.waitForSelector('#status.replay');
        const blocked=await page.locator('#status pre').textContent();
        assert.ok(blocked.includes(buildName));
        assert.match(blocked,/Création différée/);
        assert.match(blocked,/WebGL 2 standard · désactivé/);
        assert.match(await page.locator('#video-note').innerText(),/chrome:\/\/gpu/);
        assert.match(await page.locator('#video-note').innerText(),/seuil de plantages/);
        assert.deepEqual(await page.evaluate(()=>window.contextAttempts),
          [original,original,{...original,powerPreference:'default'},{...original,powerPreference:'low-power'},null]);
        assert.deepEqual(errors,[]);
        assert.deepEqual(requests,[probeURL,url,url]);
        console.log('Hidden launch, delayed GPU retry and persistent Chrome refusal verified');
        await page.goto('about:blank');
        requests.length=0;
        // A loss during getContext() must be recoverable even before
        // Three starts. Recovery must not bypass the hardware requirement.
        await page.goto(url+'#loss');
        await page.waitForSelector('#status.replay');
        assert.equal(await page.evaluate(()=>window.didRestore),true);
        assert.match(await page.locator('#status pre').textContent(),/SwiftShader/i);
        assert.deepEqual(errors,[]);
        assert.deepEqual(requests,[url]);
        console.log('The GPU-only build restores the initial context and still rejects software');
      }
    }
  }finally{await browser.close();}
}
