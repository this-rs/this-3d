// Exercise the live worker and the self-contained file, including the actual WebGL pixels.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
import {buildSceneV2} from '../src/scene-v2.js';
import {engines} from './support/engines.mjs';
import {buildStudio} from '../examples/water-studio/offline.mjs';
import {capture, tank} from '../examples/water-studio/simulation.mjs';

function shortClip(kind) {
  const n=10, water=tank(kind,n);
  const frames=[];
  for(let i=0;i<6;i++) {
    if (i) water.advance(.01);
    frames.push(capture(water));
  }
  water.dispose();
  return {n,frames};
}
const offline = process.argv[2] ? await readFile(process.argv[2],'utf8') : buildStudio({drop:shortClip('drop'), dam:shortClip('dam')});
const server=createServer(async (req,res)=>{
  const path = new URL(req.url,'http://127.0.0.1').pathname;
  if (path==='/offline.html' && offline) return res.writeHead(200,{'Content-Type':'text/html'}).end(offline);
  if (!/^\/(?:examples\/water-studio|src|node_modules\/three\/build)\/[\w.-]+\.(?:html|m?js)$/.test(path)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data=await readFile(new URL('..'+path,import.meta.url));
    res.writeHead(200,{'Content-Type':path.endsWith('.html')?'text/html':'text/javascript'}).end(data);
  } catch { res.writeHead(404).end(); }
});

async function pixels(page) {
  return page.evaluate(async () => {
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const canvas = document.querySelector('canvas'), gl = canvas.getContext('webgl2');
    const {width:w,height:h}=canvas;
    const data=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
    if (gl.getError()!==gl.NO_ERROR) throw new Error('WebGL readback failed');
    let sum=0;
    for(let i=0;i<data.length;i+=4) sum+=data[i]+2*data[i+1]+3*data[i+2];
    return sum;
  });
}

const browser=await chromium.launch({executablePath:engines().blink.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  const root='http://127.0.0.1:'+server.address().port;
  for (const live of [false,true]) {
    const page=await browser.newPage({viewport:{width:520,height:420}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const url = live ? root+'/examples/water-studio/index.html'
      : root+'/offline.html';
    if (!live) page.on('request',req=>{ if (req.url()!==url && !req.url().startsWith('blob:')) errors.push(req.url()); });
    await page.goto(url);
    const ready = async () => {
      await page.waitForFunction(()=>Number(document.querySelector('#progress').max)>3 || !document.querySelector('#fail').hidden);
      assert.equal(await page.textContent('#fail'),'');
    };
    await ready();
    await page.locator('#progress').press('Home');
    const drop = await pixels(page);
    assert.ok(drop>0);
    await page.click('#play');
    await page.waitForFunction(()=>Number(document.querySelector('#progress').value)>0);
    await page.locator('#progress').press('End');
    assert.notEqual(await pixels(page),drop);
    await page.click('#dam');
    await ready();
    const dam=await pixels(page);
    assert.notEqual(dam,drop);
    await page.click('#colour');
    assert.notEqual(await pixels(page),dam);
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#scene')]);
    const file=await readFile(await download.path(),'utf8');
    assert.ok(Buffer.byteLength(file)<=524288);
    const scene=buildSceneV2(JSON.parse(file),{quality:'high'});
    assert.equal(scene.objects.get('water').material.ior,1.333);
    scene.dispose();
    await page.click('#zoom');
    await page.locator('canvas').press('ArrowLeft');
    await page.setViewportSize({width:375,height:720});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
    await page.click('#drop');
    await ready();
    assert.deepEqual(errors,[]);
    console.log(live ? 'Live worker' : 'Offline', 'OK', {drop,dam});
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
