// Start on the paused approach, without clicking the canvas or a preset.
// Observe the bundled player's presented positions, never the walk solver.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const gpu=process.argv.includes('--gpu');
const html=buildDescent(undefined,gpu?{gpuOnly:true}:{webgl:true});
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--disable-dev-shm-usage',...gpu?['--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader']]});
try{
  const page=await browser.newPage({offline:true,viewport:{width:384,height:216}});
  const path='http://127.0.0.1/nadir.html?rendu=local',errors=[],requests=[];
  page.setDefaultTimeout(90000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.route(path,route=>{
    requests.push(route.request().url());
    return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
  });
  const canvas=page.locator('main canvas');
  const position=()=>canvas.evaluate(({dataset:d})=>({x:Number(d.walkX),z:Number(d.walkZ)}));
  async function approach(hash){
    await page.goto(path+hash);
    await page.waitForFunction(()=>{
      const seek=document.querySelector('#seek');
      return document.querySelector('#status').hidden && !document.body.classList.contains('landed') &&
        seek.valueAsNumber>0 && seek.valueAsNumber<Number(seek.max);
    });
    assert.equal(await page.getAttribute('#play','title'),'Lecture');
  }
  async function moved(){
    await page.waitForFunction(()=>document.body.classList.contains('landed') &&
      !document.querySelector('#spawn').hidden);
    const hash=new URL(page.url()).hash;
    assert.match(hash,/^#sol=/);
    assert.deepEqual(hash.slice(5).split(',').map(Number),[0,0]);
    const p=await position();
    assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.z));
    return p;
  }
  async function direction(key,axis,sign){
    const start=await position();
    await page.keyboard.down(key);
    try{
      await page.waitForFunction(({axis,sign,start})=>{
        const d=document.querySelector('main canvas').dataset;
        const value=Number(axis==='x'?d.walkX:d.walkZ);
        return (value-start)*sign>0;
      },{axis,sign,start:start[axis]});
    }finally{await page.keyboard.up(key);}
  }

  async function checkExit(){
    // The guided view runs on this canvas and restores the normal
    // simulation rate when the visitor takes over from slow motion.
    await page.goto(path+'#gouttes');
    await page.waitForFunction(()=>document.querySelector('#status').hidden);
    await page.waitForFunction(()=>document.body.classList.contains('exiting')&&
      Number(document.querySelector('main canvas').dataset.walkZ)<-49);
    if(process.argv.includes('--wasm'))assert.equal(await canvas.getAttribute('data-terrain'),'rust-wasm');
    assert.equal(await page.inputValue('#outfit'),'wetsuit');
    await page.locator('#exit-rate').click();
    assert.equal(await page.textContent('#exit-rate'),'Vitesse normale');
    await page.keyboard.press('r');
    await page.keyboard.down('w');
    await page.waitForFunction(()=>!document.body.classList.contains('exiting')&&
      document.body.classList.contains('swimming'));
    await page.keyboard.up('w');
    assert.equal(await page.inputValue('#speed'),'1');
  }
  async function flyLake(){
    await approach('#survol');
    const t=await page.locator('#seek').evaluate(s=>s.valueAsNumber/Number(s.max));
    assert.ok(Math.abs(t-.795)<.001);
    assert.equal(await page.getAttribute('#breeze','aria-pressed'),'true');
    await page.keyboard.press('PageDown');
    await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber/
      Number(document.querySelector('#seek').max)>.81);
    await page.keyboard.press('w');
    await page.waitForFunction(()=>document.body.classList.contains('swimming'));
    assert.ok((await position()).z< -110);
    assert.equal(await page.inputValue('#outfit'),'wetsuit');
  }
  const coldLake=process.argv.includes('--survol');
  if(coldLake)await flyLake();
  const coldExit=process.argv.includes('--exit');
  if(coldExit)await checkExit();
  await approach('#vol=0,0,0.8561');
  await page.keyboard.press('Control+s');
  assert.match(page.url(),/#vol=0,0,0\.8561$/);
  await page.keyboard.press('z');
  await moved();
  await page.goto(path+'#sol');
  await page.waitForFunction(()=>document.body.classList.contains('landed')&&
    document.querySelector('#spawn').hidden&&document.querySelector('#person').ariaPressed==='true');
  await page.keyboard.press('PageUp');
  await page.keyboard.press('w');
  await moved();
  // A distinct spelling resets the same site through normal hash navigation.
  await approach('#vol=0,0,0.85610');
  await page.keyboard.down('w');
  const first=await moved();
  await page.waitForFunction(z=>Number(document.querySelector('main canvas').dataset.walkZ)<z,first.z);
  await page.keyboard.up('w');
  // Allow the inertial stop before checking for stuck keys. The live
  // breeze continues to redraw even after the explorer comes to rest.
  await page.waitForFunction(async()=>{
    const d=document.querySelector('main canvas').dataset,z=d.walkZ;
    for(let i=0;i<4;i++)await new Promise(resolve=>requestAnimationFrame(resolve));
    return d.walkZ===z;
  });
  await direction('a','x',-1);
  await direction('s','z',1);
  await direction('d','x',1);
  await direction('q','x',-1);
  if(!coldLake)await flyLake();
  if(!coldExit)await checkExit();
  // A new coast can still be building when a short press is released.
  // The press must move the walker on the new chart, never on the old one.
  await page.goto(path+'#vol=43,5,0.2');
  await page.waitForFunction(()=>!document.body.classList.contains('landed')&&
    !document.querySelector('main canvas').hasAttribute('data-walk-x'));
  await page.keyboard.press('w');
  await page.waitForFunction(()=>document.body.classList.contains('landed')&&
    !document.querySelector('#spawn').hidden);
  assert.match(new URL(page.url()).hash,/^#sol=/);
  assert.deepEqual(new URL(page.url()).hash.slice(5).split(',').map(Number),[43,5]);
  assert.equal(await page.inputValue('#outfit'),'wetsuit');
  if(process.argv.includes('--forests')){
    await approach('#vol=4,122,0.82');
    const menu=page.locator('#forest-site');
    for(const site of ['39,-84','-63,-174','-48,-140','4,122']){
      await menu.selectOption(site);
      await page.waitForFunction(()=>document.querySelector('main canvas').ariaBusy==='false'&&
        Math.abs(document.querySelector('#seek').valueAsNumber/Number(document.querySelector('#seek').max)-.82)<.001);
      const hash=new URL(page.url()).hash;
      assert.match(hash,/^#vol=/);
      assert.deepEqual(hash.slice(5).split(',').map(Number),[...site.split(',').map(Number),.82]);
      assert.equal(await menu.inputValue(),'');
      assert.equal(await page.getAttribute('#play','title'),'Lecture');
      console.log('Forest transfer',hash,await canvas.getAttribute('data-terrain'));
    }
    await page.keyboard.press('w');
    await page.waitForFunction(()=>document.body.classList.contains('landed'));
    await menu.selectOption('39,-84');
    await page.waitForFunction(()=>document.querySelector('main canvas').ariaBusy==='false'&&
      document.body.classList.contains('landed'));
    const hash=new URL(page.url()).hash;
    assert.match(hash,/^#sol=/);
    assert.deepEqual(hash.slice(5).split(',').map(Number),[39,-84]);
    await page.goto(path+'#racines');
    await page.waitForFunction(()=>{
      const canvas=document.querySelector('main canvas');
      return canvas.ariaBusy==='false'&&document.body.classList.contains('landed')&&
        Math.abs(Number(canvas.dataset.walkX)-4.16)<.01&&Math.abs(Number(canvas.dataset.walkZ)-5.86)<.01;
    });
    assert.equal(await page.getAttribute('#person','aria-pressed'),'false');
    await direction('s','z',1);
  }
  assert.deepEqual(requests,[path]);
  assert.deepEqual(errors,[]);
  console.log('Paused approach, direct ground, zoom interruption, movement, exit, replay, release and new site passed');
}finally{await browser.close();}
