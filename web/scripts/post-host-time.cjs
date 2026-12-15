const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {build} = require('esbuild');
const {createServer} = require('node:http');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');

async function main() {
  const bundle = await build({stdin:{resolveDir:root, contents:`
    import {mountSceneV2} from './src/scene-v2.js';
    globalThis.mount = mountSceneV2;
  `}, bundle:true, write:false, format:'iife'});
  const server = createServer((req,res)=>{
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (req.url === '/') return res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'; script-src 'self'; base-uri 'none'"}).end('<canvas id="view"></canvas><script src="/bundle.js"></script>');
    if (req.url === '/bundle.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bundle.outputFiles[0].text);
    res.writeHead(404).end();
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try {
    browser = await chromium.launch({
      ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),
      args:['--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
    });
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*', route=>{
      const url=new URL(route.request().url());
      return url.origin===origin&&['/','/bundle.js'].includes(url.pathname)?route.continue():route.abort();
    });
    await page.goto(origin);
    const rows=await page.evaluate(()=>{
      let wall=0;
      // Two simulated wall samples are deliberate, not timers that can land on the same phase.
      Object.defineProperty(performance,'now',{configurable:true,value:()=>wall});
      const canvas=document.querySelector('#view');
      const view=mount(canvas,{version:'2',post:{grain:{strength:.25}},nodes:[{id:'one',primitive:{kind:'box'}}]});
      try {
        view.resize(80,64,1);
        const copy=document.createElement('canvas');
        copy.width=80;copy.height=64;
        const ctx=copy.getContext('2d',{willReadFrequently:true});
        const read=(time,clock)=>{
          wall=clock;view.render(time);ctx.drawImage(canvas,0,0);
          return ctx.getImageData(0,0,80,64).data;
        };
        const distance=(a,b)=>a.reduce((n,x,i)=>n+(Math.abs(x-b[i])>1),0);
        const a=read(.25,111), b=read(.75,111), replay=read(.25,571);
        const live=distance(read(undefined,123),read(undefined,543));

        // Count actual writes to the browser's canvas attributes, not calls to our API.
        let writes=0;
        for (const key of ['width','height']) {
          const attr=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,key);
          Object.defineProperty(canvas,key,{
            get:()=>attr.get.call(canvas),set:value=>{writes++;attr.set.call(canvas,value);},
          });
        }
        const frame=read(.25,111);
        for(let i=0;i<12;i++) view.resize(80,64,1);
        ctx.drawImage(canvas,0,0);
        const unchanged={writes,delta:distance(frame,ctx.getImageData(0,0,80,64).data)};
        writes=0;
        view.resize(100,70,1.25);
        const resized={writes,width:canvas.width,height:canvas.height,aspect:view.camera.aspect};
        view.render(.25);
        const check=document.createElement('canvas');
        check.width=canvas.width;check.height=canvas.height;
        const scaled=check.getContext('2d',{willReadFrequently:true});
        scaled.drawImage(canvas,0,0);
        const pixels=scaled.getImageData(0,0,check.width,check.height).data;
        const rendered=pixels.some((x,i)=>i%4!==3 && x>0);
        // Repair externally changed backing-buffer dimensions on the next resize.
        canvas.width=12;
        writes=0;
        view.resize(100,70,1.25);
        const repaired={writes,width:canvas.width,height:canvas.height};
        return {sameTime:distance(a,replay), otherTime:distance(a,b),live,unchanged,resized,repaired,rendered};
      } finally {view.dispose();delete performance.now;}
    });
    assert.equal(rows.sameTime,0,'at fixed scene time a different wall clock must not alter pixels: '+JSON.stringify(rows));
    assert.ok(rows.otherTime>300,'a different scene time should change the grain');
    assert.ok(rows.live>300,'implicit live time should still change the grain');
    assert.deepEqual(rows.unchanged,{writes:0,delta:0},'same viewport must keep the painted frame');
    assert.deepEqual(rows.resized,{writes:2,width:125,height:87,aspect:100/70});
    assert.deepEqual(rows.repaired,{writes:2,width:125,height:87});
    assert.ok(rows.rendered,'the composer must still render after changing dimensions and pixel ratio');
    console.log(JSON.stringify({version:browser.version(),...rows}));
  } finally {await browser?.close();await new Promise(ok=>server.close(ok));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
