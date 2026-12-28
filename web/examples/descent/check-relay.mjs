// Exercise a real offscreen WebGL context from a client without WebGL.
// From web/: node examples/descent/check-relay.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';
import {createRelay} from './serve-webgl.mjs';

const html=buildDescent(undefined,{webgl:true}),relay=createRelay({mesa:process.argv.includes('--mesa')});
const server=createServer((req,res)=>{
  if(req.url==='/nadir-frame')return relay(req,res);
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end(html);
}).listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try{
  browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
    args:['--disable-webgl','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:720,height:405}});
  const failures=[];
  let last;
  page.on('pageerror',e=>failures.push(e.message));
  async function frame(name,action,test){
    const waiting=page.waitForResponse(response=>{
      if(!response.url().endsWith('/nadir-frame'))return false;
      if(response.request().postDataJSON().release)return false;
      assert.equal(response.status(),200);
      const state=response.request().postDataJSON();
      const meta=JSON.parse(response.headers()['x-nadir']);
      return test(meta,state);
    },{timeout:80000});
    await action();
    const response=await waiting;
    const meta=JSON.parse(response.headers()['x-nadir']);
    await response.finished();
    await page.waitForFunction(t=>document.querySelector('canvas').dataset.progress===String(t),meta.progress);
    if(name==='drag')await page.waitForFunction(()=>!document.querySelector('#ff-coords').textContent.endsWith(' 0.00°'));
    const png=Buffer.from(await page.locator('canvas').evaluate(canvas=>canvas.toDataURL().split(',')[1]),'base64');
    assert.equal(png.readUInt32BE(16),720);
    assert.equal(png.readUInt32BE(20),405);
    assert.equal(meta.terrain,'rust-wasm');
    assert.ok(meta.hdr&&meta.samples===4);
    console.log(name,meta.progress,meta.x,meta.z,meta.swimming,meta.under);
    last={...meta,id:response.request().postDataJSON().id};
    return png;
  }
  const globe=await frame('orbit',()=>page.goto('http://127.0.0.1:'+server.address().port+'/#monde'),m=>m.progress===0);
  await page.selectOption('#ff-weather','0');
  const moved=await frame('drag',async()=>{
    await page.mouse.move(360,200);
    await page.mouse.down();
    await page.mouse.move(399,216,{steps:5});
    await page.mouse.up();
  },(_,s)=>Math.abs(s.lon)>1);
  assert.notDeepEqual(globe,moved);
  await page.click('#ff-home');
  await frame('clouds',()=>page.click('#ff-clouds'),(m,s)=>m.progress===.46&&s.lat===0&&s.lon===0);
  await frame('ground',()=>page.click('#ff-ground'),m=>m.progress===1&&!m.wet);
  await frame('walk',()=>page.keyboard.press('z',{delay:600}),m=>m.z<-.15&&!m.coasting);
  const position=last;
  // Expire the idle page without reloading the client. A view change
  // should still show the last place we reached on foot.
  const release=await page.request.post('http://127.0.0.1:'+server.address().port+'/nadir-frame',
    {data:{id:last.id,release:true}});
  assert.equal(release.status(),204);
  await frame('resume',()=>page.keyboard.press('v'),(m,s)=>s.third&&m.progress===1);
  assert.equal(last.x,position.x);
  assert.equal(last.z,position.z);
  assert.equal(last.heading,position.heading);
  const choose=hash=>page.getByLabel('Choisir une vue').selectOption(hash);
  await frame('lake',()=>choose('#lac'),(m,s)=>s.scene==='#lac'&&m.z===-44&&s.third);
  await frame('close',()=>choose('#nage'),(m,s)=>s.scene==='#nage'&&m.z===-47.2&&s.yaw===.75&&s.third);
  await frame('swim',()=>page.getByRole('button',{name:'Nage',exact:true}).click(),m=>m.z===-61&&m.swimming);
  await frame('dive',()=>page.keyboard.press('c',{delay:1600}),m=>m.under);
  await frame('return',()=>page.click('#ff-orbit'),m=>m.progress===0);
  assert.deepEqual(failures,[]);
}finally{
  await browser?.close();
  server.close();
  await relay.close();
}
