// Check the actual module graph and the standalone build, including the rendered pixels.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {engines} from './support/engines.mjs';
import {buildStudio} from '../examples/fire-studio/offline.mjs';
import {FUELS} from '../src/combustion.js';

const server=createServer(async (req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(!/^\/(?:examples\/fire-studio|src|presentation|node_modules\/three\/build)\/[\w.-]+\.(?:html|m?js)$/.test(path)){
    res.writeHead(404).end();return;
  }
  try{
    const body=await readFile(new URL('..'+path,import.meta.url));
    res.writeHead(200,{'Content-Type':path.endsWith('.html')?'text/html':'text/javascript'}).end(body);
  }catch{res.writeHead(404).end();}
});

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
async function open(width){
  const page=await browser.newPage({viewport:{width,height:810},reducedMotion:'reduce'});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  return page;
}
try{
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  const live=await open(960);
  await live.goto('http://127.0.0.1:'+server.address().port+'/examples/fire-studio/index.html');
  assert.equal(await live.locator('#available').innerText(),'12,28 MJ');
  assert.equal(await live.locator('#power').innerText(),'15,35 kW');
  assert.equal(await live.locator('#fallback').isVisible(),false);
  // The reusable renderer is detachable. Verify the whole cycle before
  // exercising the standalone user interface.
  await live.evaluate(async ()=>{
    const {createFireView}=await import('/presentation/fire.js');
    const {createFire}=await import('/src/combustion.js');
    const {Scene}=await import('/node_modules/three/build/three.module.js');
    const view=createFireView({steps:24}), scene=new Scene();
    scene.add(view.object);
    const fire=createFire({fuel:'wood',massKg:1});
    fire.ignite();
    const {powerW}=fire.step({dt:.25,feedKgS:.001,airKgS:.012});
    const stock=fire.remainingKg;
    const render=powerW=>view.update({fuel:'wood',time:2,powerW});
    if(render(0)!==0||view.object.visible||!(render(powerW)>render(powerW/2)))throw new Error('Bad intensity');
    let disposed=0;
    const [volume,sparks]=view.object.children;
    for(const asset of [volume.geometry,volume.material,volume.material.uniforms.field.value,sparks.geometry,sparks.material]){
      asset.addEventListener('dispose',()=>disposed++);
    }
    view.dispose();view.dispose();
    if(disposed!==5||scene.children.length||stock!==fire.remainingKg)throw new Error('Fire view lifetime');
  });
  await live.click('#info');
  assert.equal(await live.locator('tbody tr').count(),6);
  await live.keyboard.press('Escape');
  await live.close();

  const page=await open(390);
  await page.context().setOffline(true);
  await page.setContent(buildStudio());
  await page.waitForSelector('#heading:not(:empty)');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const canvas=page.locator('canvas');
  const screenshot=()=>canvas.screenshot({animations:'disabled'});
  const set=async (name,n)=>page.locator('#'+name).evaluate((el,n)=>{
    el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));
  },n);
  for(const name of FUELS){
    await page.click('[data-fuel="'+name+'"]');
    assert.equal(await page.locator('#moisture').isDisabled(),!['wood','charcoal'].includes(name));
    if(name==='wax')assert.equal(await page.locator('#power').innerText(),'60,2 W');
    if(name==='methane')assert.equal(await page.locator('#power').innerText(),'3,00 kW');
    const flame=await screenshot();
    await page.click('#toggle');
    assert.equal(await page.locator('#power').innerText(),'0,0 W');
    const off=await screenshot();
    assert.ok(!flame.equals(off)&&off.length>5000,name+' switches off');
  }
  await page.click('[data-fuel="wood"]');
  await set('air',0);
  assert.equal(await page.locator('#toggle').isDisabled(),true);
  await set('air',2);
  assert.equal(await page.locator('#power').innerText(),'0,0 W');
  await page.click('#toggle');
  await page.click('#pause');
  await page.waitForFunction(()=>document.querySelector('#state').textContent==='Air limité');
  await page.waitForFunction(()=>document.querySelector('time').textContent!=='00:00,0');
  await page.click('#pause');
  assert.ok(parseFloat(await page.locator('#power').innerText())<7);
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
  const [keys,values]=(await readFile(await download.path(),'utf8')).trim().split('\r\n').map(row=>row.split(';'));
  const n=key=>Number(values[keys.indexOf(key)].replace(',','.'));
  assert.ok(n('burnedKg')>0&&n('netJ')>0&&n('dryingJ')>0);
  assert.ok(Math.abs(n('co2Kg')+n('waterKg')-n('burnedKg')-n('evaporatedKg')-n('oxygenKg'))<1e-10);
  await page.click('#reset');
  assert.equal(await page.locator('time').innerText(),'00:00,0');
  assert.deepEqual(errors,[]);
  console.log('Fire studio OK: '+browser.version()+', six WebGL sources, offline, starvation, relight, pause, CSV and reset.');
}finally{
  await browser.close();server.close();
}
