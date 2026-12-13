import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createGateHost} from './gate-host.mjs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const args=process.argv.slice(2);
if(args.length && (args.length!==2||args[0]!=='--artifact'))throw Error('Usage: test-gate-browser.mjs [--artifact FILE]');
const artifact=args.length?JSON.parse(await readFile(args[1],'utf8')):null;
const {outputFiles}=await build({
  absWorkingDir:new URL('.',import.meta.url).pathname, bundle:true, write:false,format:'iife',platform:'browser',
  stdin:{contents:`import {createGateHost} from './gate-host.mjs';
    import {mountGateCanvas} from './gate-canvas.mjs';
    window.fixture={createGateHost,mountGateCanvas};`,resolveDir:new URL('.',import.meta.url).pathname},
});
const browser=await chromium.launch({
  ...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-proxy-server'],
});
const sensorMiss=artifact?.experiment.triggerTick===null;
const host=await createGateHost({sensorMiss});
try {
  const request={baseRevision:0,id:'ecluse',behavior:'raise-on-sensor'};
  const proposal=await host.preview(request);
  const committed=await host.commit({baseRevision:0,proposal:proposal.proposal});
  const reference=await host.experiment({revision:committed.revision,documentHash:committed.documentDigest});
  if(artifact){
    // Admit the handoff against the independent installed-package witness, but
    // give Chromium the exact JSON emitted by the upstream Harness caller.
    deepEqual(artifact.scene,host.snapshot().scene);
    deepEqual(artifact.experiment,reference);
  }
  for(const size of [{width:820,height:520},{width:380,height:320}]){
    const page=await browser.newPage({viewport:size,serviceWorkers:'block'});
    try {
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.context().route('**/*',route=>{
        const url=route.request().url();
        if(url==='https://lock-probe.test/')return route.fulfill({contentType:'text/html',body:
          '<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>'+
          '<canvas aria-label="Écluse" width="'+size.width+'" height="'+size.height+'"></canvas>'+
          '<script src="/gate.js"></script>'});
        if(url==='https://lock-probe.test/gate.js')return route.fulfill({contentType:'text/javascript',body:outputFiles[0].text});
        errors.push(url);return route.abort();
      });
      await page.goto('https://lock-probe.test/');
      const browserRun=await page.evaluate(async ({request,artifact})=>{
        const canvas=document.querySelector('canvas');
        if(artifact){
          window.view=window.fixture.mountGateCanvas(canvas,artifact.scene);
          window.exp=artifact.experiment;
          return window.exp;
        }
        const host=await window.fixture.createGateHost();
        const start=host.snapshot();
        const p=await host.preview(request);
        if(JSON.stringify(start)!==JSON.stringify(host.snapshot()))throw Error('preview mutated live world');
        const committed=await host.commit({baseRevision:0,proposal:p.proposal});
        window.view=window.fixture.mountGateCanvas(canvas,committed.scene);
        window.exp=await host.experiment({revision:committed.revision,documentHash:committed.documentDigest});
        host.dispose();
        return window.exp;
      },{request,artifact});
      deepEqual(browserRun,reference,'independent Chromium and Node receipts & poses');
      const canvas=page.locator('canvas');
      const colorCenters=async key=>{
        await page.evaluate(key=>window.view.setFrame(window.exp[key].frames.at(-1)),key);
        const png=await canvas.screenshot();
        if(process.env.GATE_SCREENSHOTS)await writeFile(process.env.GATE_SCREENSHOTS+'/'+size.width+'-'+key+'.png',png);
        return page.evaluate(async png=>{
          const img=new Image();
          img.src='data:image/png;base64,'+png;await img.decode();
          const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
          const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
          const data=ctx.getImageData(0,0,c.width,c.height).data;
          const centers=[[0,0,0],[0,0,0]];
          for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
            const i=(y*c.width+x)*4,[r,g,b]=[data[i],data[i+1],data[i+2]];
            const index=r>165&&r>g*1.35&&g>b*1.15?0:r>190&&g>140&&g>1.8*b?1:-1;
            if(index>=0){centers[index][0]+=x;centers[index][1]+=y;centers[index][2]++;}
          }
          return centers.map(([x,y,count])=>({x:x/count,y:y/count,count}));
        },png.toString('base64'));
      };
      const control=await colorCenters('control'), treatment=await colorCenters('treatment');
      if(process.env.GATE_SCREENSHOTS)console.error({control,treatment});
      for(const row of [control,treatment])for(const point of row)ok(point.count>20,'actual gate/ball colour visible');
      if(sensorMiss) {
        deepEqual(control,treatment,'miss must not visibly lift the gate or move the buoy past it');
      } else {
        ok(control[0].y-treatment[0].y>size.height*.08,'rendered gate visibly lifts');
        ok(treatment[1].x-control[1].x>size.width*.15,'rendered buoy visibly passes the gate');
      }
      deepEqual(errors,[]);
      console.log(JSON.stringify({size,gateRisePixels:control[0].y-treatment[0].y,buoyDeltaPixels:treatment[1].x-control[1].x,
        artifact:artifact!==null,receiptsPerArm:reference.control.frames.length,receiptDigest:reference.verification.receiptDigest}));
    } finally {await page.close();}
  }
  if(artifact){
    const dir=await mkdtemp(join(tmpdir(),'this-gate-viewer-'));
    const output=join(dir,'viewer.html');
    try {
      execFileSync(process.execPath,[fileURLToPath(new URL('./export-viewer.mjs',import.meta.url)),args[1],output]);
      const page=await browser.newPage({viewport:{width:380,height:600},serviceWorkers:'block'});
      try {
        const errors=[], external=[];
        page.on('pageerror',error=>errors.push(error.message));
        await page.context().route(/^https?:/,route=>{external.push(route.request().url());return route.abort();});
        await page.goto(pathToFileURL(output).href);
        await page.locator('#receipt').waitFor({state:'visible'});
        equal(await page.locator('#receipt').textContent(),reference.verification.receiptDigest);
        const description=await page.locator('#scenario').textContent();
        ok(sensorMiss ? description.includes('ne détecte pas') : description.includes('tick '+reference.triggerTick));
        await page.locator('#tick').press('Home');
        equal(await page.locator('output').textContent(),'1 / 150');
        deepEqual(errors,[]);
        deepEqual(external,[]);
      } finally {await page.close();}
    } finally {await rm(dir,{recursive:true,force:true});}
  }
} finally {host.dispose();await browser.close();}
