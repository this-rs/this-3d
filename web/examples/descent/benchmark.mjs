// From web/ run node examples/descent/benchmark.mjs [width] [--gpu]. No image export.
// Measures animation callbacks in the actual player, not GPU timestamps.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';
import {eyeHeight,duration as seconds} from './site.js';
import {summarize} from './timing.js';

const gpu=process.argv.includes('--gpu');
const width=Number(process.argv.slice(2).find(arg=>arg!=='--gpu')??1280);
assert.ok(Number.isInteger(width) && width>=320 && width<=1920 && width%16===0);
const height=width*9/16, duration=seconds*1000;
const rounded=n=>Math.round(n*100)/100;
const html=buildDescent();
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:gpu?['--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage({offline:true,viewport:{width,height},deviceScaleFactor:1});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.setContent(html);
  await page.waitForFunction(()=>document.querySelector('#status')?.hidden||document.querySelector('#status.replay,#free-flight'),null,{timeout:90000});
  if(await page.locator('#free-flight').count())throw Error('WebGL 2 unavailable. Canvas 2D flight excluded from WebGL benchmark.');
  if(await page.locator('#status.replay').count())
    throw Error('3D initialization failed: '+await page.locator('#status pre').innerText());
  assert.deepEqual(errors,[]);
  const {marks,...report}=await page.evaluate(async hardware=>{
    const $=q=>document.querySelector(q);
    const play=$('#play'),seek=$('#seek'),status=$('#status');
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const gl=$('canvas').getContext('webgl2');
    if(!gl || !status.hidden || seek.valueAsNumber!==0 || !$('#height').textContent.endsWith('km'))
      throw Error('Orbital frame unavailable');
    const debug=gl.getExtension('WEBGL_debug_renderer_info');
    const renderer=gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
    if(hardware&&(!debug||/swiftshader|llvmpipe|softpipe|software/i.test(renderer)))
      throw Error('A hardware driver was requested, got '+renderer);
    const drain=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
    drain();
    if(gl.getError() || gl.isContextLost())throw Error('WebGL initialization failed');
    const marks=[];
    let start;
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('Flight timed out')),60000);
      // The player queues its next callback before this observer queues its
      // own. The first pair marks t=0 and reuses the initial orbital draw.
      function observe(now){
        start??=performance.now();
        marks.push(now);
        if(!status.hidden || document.hidden){
          clearTimeout(timeout);
          reject(Error('Flight interrupted'));
        }else if(play.ariaLabel==='Pause')requestAnimationFrame(observe);
        else{
          clearTimeout(timeout);
          resolve();
        }
      }
      play.click();
      requestAnimationFrame(observe);
    });
    drain();
    const wallMS=performance.now()-start;
    if(seek.valueAsNumber!==Number(seek.max) || !$('#direction').classList.contains('up'))
      throw Error('Player stopped before reaching ground');
    return {marks,renderer,wallMS,readout:$('#result').textContent,finalHeight:$('#height').textContent,
      width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,samples:gl.getParameter(gl.SAMPLES),
      glError:gl.getError(),contextLost:gl.isContextLost()};
  },gpu);
  assert.deepEqual(errors,[]);
  assert.equal(report.width,width);
  assert.equal(report.height,height);
  assert.equal(report.glError,0);
  assert.equal(report.contextLost,false);
  assert.equal(report.finalHeight,eyeHeight.toLocaleString('fr-FR')+' m');
  const elapsed=marks.at(-1)-marks[0];
  assert.ok(elapsed>=duration-.01,'Incomplete flight');
  const thirds=[[],[],[]];
  const intervals=marks.slice(1).map((end,i)=>{
    const dt=end-marks[i];
    assert.ok(dt>0);
    // Attribute each interval to the newly rendered frame's timeline third.
    thirds[Math.min(2,Math.floor(3*(end-marks[0])/duration))].push(dt);
    return dt;
  });
  const measured=summarize(intervals);
  const local=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1});
  assert.ok(report.readout.includes(local.format(measured.fps)+' i/s'));
  assert.ok(report.readout.includes(local.format(measured.p95MS)+' ms'));
  console.log(JSON.stringify({chromium:browser.version(),...report,wallMS:rounded(report.wallMS),
    fpsIncludingFinalDrain:rounded(1000*intervals.length/report.wallMS),durationMS:rounded(elapsed),
    ...measured,thirds:thirds.map(summarize)},null,2));
}finally{await browser.close();}
