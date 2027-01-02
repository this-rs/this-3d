// Test both fast input and the final full-resolution image on the selected software renderer.
// Run separately on a quiet machine. Results include PNG transport.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';
import {createRelay} from './serve-webgl.mjs';

const html=buildDescent(undefined,{webgl:true}),relay=createRelay({mesa:process.argv.includes('--mesa')});
let active=0,peak=0,total=0;
const server=createServer((req,res)=>{
  if(req.url==='/nadir-frame'){
    peak=Math.max(peak,++active);
    total++;
    res.on('finish',()=>active--);
    return relay(req,res);
  }
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end(html);
}).listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try{
  browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
    args:['--disable-webgl','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1180,height:757}});
  const failures=[],times=[];
  page.on('pageerror',error=>failures.push(error.message));
  page.on('response',response=>{
    if(!response.url().endsWith('/nadir-frame'))return;
    if(response.status()===204)return;
    const state=response.request().postDataJSON();
    const meta=JSON.parse(response.headers()['x-nadir']??'{}');
    if(!meta.hdr||meta.samples!==4||!meta.software)failures.push('Invalid WebGL profile');
    response.finished().then(()=>{
      const {startTime,responseEnd}=response.request().timing();
      const elapsed=Math.round(responseEnd);
      times.push({startTime,elapsed,width:state.w,progress:state.progress,weather:state.weatherTime,time:state.time});
      console.log(state.progress,state.w,state.h,elapsed+' ms',meta.driver);
    });
  });
  const image=async(progress,width)=>page.waitForFunction(([t,w])=>{
    const canvas=document.querySelector('canvas');
    return canvas.width===w&&canvas.dataset.progress===String(t);
  },[progress,width],{timeout:80000});
  if(process.argv.includes('--prime'))await relay.prime();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?navigation=1#monde');
  await image(0,1180);
  // A second slider input overtakes the first readback. Both frames
  // should be visible in order, at the original resolution.
  const slide=value=>page.locator('#ff-zoom').evaluate((slider,value)=>{
    slider.value=value;
    slider.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
  const started=page.waitForRequest(r=>r.url().endsWith('/nadir-frame')&&r.postDataJSON().progress===.025);
  await slide(250);
  await started;
  await slide(500);
  await image(.025,1180);
  await image(.05,1180);
  await page.click('#ff-ground');
  await image(1,1180);
  assert.ok(times.every(t=>t.width===1180),'A legacy link must not reduce the image');
  const still=total;
  // An old client would enqueue another full draw within 350 ms.
  await new Promise(resolve=>setTimeout(resolve,1500));
  assert.equal(total,still);
  await page.click('.ff-mode summary');
  await page.getByRole('button',{name:'Autoriser l’aperçu 480 px'}).click();
  await page.mouse.move(550,340);
  await page.mouse.down();
  await page.mouse.move(575,330,{steps:10});
  await page.mouse.up();
  await image(1,480);
  await image(1,1180);
  await page.click('#ff-clouds');
  await image(.46,480);
  await image(.46,1180);
  await page.click('#ff-ground');
  await image(1,480);
  await image(1,1180);
  assert.equal(peak,1);
  assert.deepEqual(failures,[]);
  for(let i=1;i<times.length;i++){
    const a=times[i-1],b=times[i];
    if(a.width===480&&b.width===1180){
      assert.equal(a.weather,b.weather);
      assert.equal(a.time,b.time);
    }
  }
  for(const w of [480,1180]){
    const ms=times.filter(t=>t.progress===1&&t.width===w).map(t=>t.elapsed);
    assert.ok(ms.length>=2);
    console.log(w,'median (upper)',ms.sort((a,b)=>a-b)[Math.floor(ms.length/2)]);
  }
}finally{
  await browser?.close();
  server.close();
  await relay.close();
}
