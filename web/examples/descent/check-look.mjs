// Measure local orientation corrections while a real frame is in flight.
// These do not count as new scene renders. From web/ run
// xvfb-run -a node examples/descent/check-look.mjs --mesa
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';
import {createRelay,htmlResponse} from './serve-webgl.mjs';

const html=htmlResponse(buildDescent(undefined,{webgl:true}));
const relay=createRelay({mesa:process.argv.includes('--mesa')});
const server=createServer((req,res)=>req.url==='/nadir-frame'?relay(req,res):html(req,res)).listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try{
  browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
    args:['--disable-webgl','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1180,height:757}});
  const failures=[],frames=[];
  page.on('pageerror',error=>failures.push(error.message));
  page.on('response',response=>{
    if(!response.url().endsWith('/nadir-frame')||response.status()===204)return;
    const meta=JSON.parse(response.headers()['x-nadir']??'{}');
    if(!meta.hdr||meta.samples!==4||!meta.software)failures.push('Invalid WebGL profile');
    frames.push({driver:meta.driver,look:meta.look,yaw:response.request().postDataJSON().yaw});
  });
  await relay.prime();
  await page.goto('http://127.0.0.1:'+server.address().port+'/#sentier');
  await page.waitForFunction(()=>document.querySelector('canvas').dataset.progress==='1',null,{timeout:80000});
  assert.equal(frames[0].look,true);
  await page.mouse.move(580,380);
  await page.mouse.down();
  const result=await page.evaluate(async()=>{
    const canvas=document.querySelector('canvas');
    const next=()=>new Promise(requestAnimationFrame);
    const start=await next(),updates=new Set();
    let now=start;
    for(let i=1;i<=45;i++){
      canvas.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,clientX:580+i*.35,clientY:380-i*.08}));
      now=await next();
      const layer=canvas.nextElementSibling;
      if(layer.tagName==='CANVAS')updates.add(layer.style.transform);
    }
    return {poses:updates.size,duration:Math.round(now-start),width:canvas.width,height:canvas.height};
  });
  await page.mouse.up();
  console.log('Local orientations',result,'WebGL frames received including first',frames.length);
  assert.ok(result.poses>=25);
  assert.equal(result.width,1180);
  assert.equal(result.height,757);
  await page.waitForFunction(()=>document.querySelectorAll('canvas').length===1,null,{timeout:80000});
  assert.ok(Math.abs(frames.at(-1).yaw+.063)<1e-5);
  assert.deepEqual(failures,[]);
  console.log(frames);
}finally{
  await browser?.close();
  server.close();
  await relay.close();
}
