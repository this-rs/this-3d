// Exercise the real offline player across a coordinate change. The
// rotation test in descent-orbit.test.mjs separately varies frame times.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const html=buildDescent(),errors=[];
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true,hasTouch:true,viewport:{width:720,height:405}});
  page.setDefaultTimeout(90000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  const path='http://127.0.0.1/nadir.html';
  let loads=0;
  await page.route(path,route=>{
    loads++;
    return route.fulfill({body:html,contentType:'text/html'});
  });
  await page.goto(path+'#monde');
  const changed=before=>page.waitForFunction(value=>{
    const coords=document.querySelector('#coords');
    return document.querySelector('#status').hidden&&
      (coords.value&&coords.value!==value&&!document.querySelector('#atlas').hidden);
  },before);
  await changed('');
  const origin=await page.textContent('#coords');
  // A pinch zooms without selecting either contact as a landing site.
  const cdp=await page.context().newCDPSession(page);
  const touch=(type,...xs)=>cdp.send('Input.dispatchTouchEvent',{
    type,touchPoints:xs.map((x,id)=>({x,id,y:205}))
  });
  await touch('touchStart',300,420);
  await touch('touchMove',260,460);
  await touch('touchEnd');
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber>76&&
    !document.querySelector('#atlas').hidden);
  assert.equal(await page.textContent('#coords'),origin);
  await cdp.detach();
  // Frozen weather must not conceal a missing input-driven redraw. A
  // short drag followed by a hold, unlike a tap, stays on the globe.
  await page.selectOption('#weather-rate','0');
  await page.mouse.move(360,200);
  await page.mouse.down();
  await page.mouse.move(365,202);
  await page.waitForTimeout(140);
  await page.mouse.up();
  await changed(origin);
  const shifted=await page.textContent('#coords');
  const beforeWheel=Number(await page.inputValue('#seek'));
  await page.mouse.wheel(0,55);
  await page.waitForFunction(before=>document.querySelector('#seek').valueAsNumber>=before+20,beforeWheel);
  assert.equal(await page.textContent('#coords'),shifted);
  assert.notEqual(await page.getAttribute('canvas','aria-busy'),'true');
  await page.click('#orbit');
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber===0);
  assert.equal(await page.textContent('#coords'),shifted);
  await page.selectOption('#weather-rate','1');
  await page.mouse.move(370,190);
  await page.mouse.down();
  await page.mouse.move(320,218,{steps:5});
  await page.mouse.up();
  await changed(shifted);
  await page.click('#pole');
  await page.waitForFunction(()=>/^90[.,]00° [NS]/.test(document.querySelector('#coords').value));
  await page.click('#rotate');
  await page.waitForFunction(()=>/90[.,]00° E/.test(document.querySelector('#coords').value));
  assert.equal(loads,1,'rotating must not recreate the landing site');
  const crossing=await page.evaluate(()=>{
    document.querySelector('#through-cloud').click();
    const route=location.hash;
    document.querySelector('#orbit').click();
    return route;
  });
  assert.equal(crossing,'#traversee-nuage=0.0000000,90.0000000');
  await page.waitForFunction(()=>!document.querySelector('#atlas').hidden);
  // Dispatch in a single task so preparation cannot finish before the
  // cancellation, regardless of processor speed or local caches.
  const cancelled=await page.evaluate(()=>{
    const canvas=window.initialCanvas=document.querySelector('canvas');
    const context=window.initialContext=canvas.getContext('webgl2');
    document.querySelector('#land-here').click();
    const seek=document.querySelector('#seek');
    seek.valueAsNumber=Number(seek.max)*.2;
    seek.dispatchEvent(new Event('input'));
    canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:275,cancelable:true}));
    const busy=canvas.ariaBusy==='true'&&location.hash.endsWith(',0.25000000');
    document.querySelector('#orbit').click();
    return !!context&&busy&&canvas.ariaBusy==='false';
  });
  assert.ok(cancelled,'scrub and wheel must compose before orbit cancels the pending build');
  await page.waitForFunction(()=>!document.querySelector('#atlas').hidden&&
    /90[.,]00° E/.test(document.querySelector('#coords').value));
  await page.click('#land-here');
  await page.waitForURL(/#vol=0\.0000000,90\.0000000$/);
  await page.waitForFunction(()=>document.querySelector('#status')?.hidden&&
    (document.querySelector('#play').title==='Pause'||document.body.classList.contains('landed')));
  await page.click('#ground');
  await page.waitForFunction(()=>document.body.classList.contains('landed'));
  assert.equal(loads,1,'a site change must keep the original document');
  assert.match(await page.textContent('#spacing'),/3,13\s*cm/);
  await page.goBack();
  await page.waitForFunction(()=>location.hash==='#monde'&&document.querySelector('canvas').ariaBusy==='false'&&
    !document.querySelector('#atlas').hidden&&/^0[.,]00° N .*0[.,]00° E$/.test(document.querySelector('#coords').value));
  assert.ok(await page.evaluate(()=>window.initialCanvas===document.querySelector('canvas')&&
    window.initialContext===window.initialCanvas.getContext('webgl2')));
  assert.equal(loads,1,'history navigation must not reload the document');
  await page.evaluate(()=>{location.hash='sillage';});
  await page.waitForFunction(()=>document.body.classList.contains('swimming'));
  await page.click('#waves');
  await page.waitForFunction(()=>!document.querySelector('#wave-scale').hidden);
  await page.keyboard.press('i');
  await page.waitForFunction(()=>document.querySelector('#wave-scale').textContent.includes('mm'));
  await page.click('#wave-scale');
  await page.waitForFunction(()=>document.querySelector('#wave-scale').textContent.includes('cm'));
  await page.keyboard.press('o');
  await page.waitForFunction(()=>document.querySelector('#wave-scale').hidden);
  assert.equal(loads,1,'wave inspection must keep the original document');
  // A transient GPU reset must preserve the player and its controls.
  const restored=await page.evaluate(async()=>{
    const canvas=window.initialCanvas,gl=window.initialContext;
    const ext=gl.getExtension('WEBGL_lose_context');
    if(!ext)return null;
    // Software rasterizers may still be finishing a large terrain pass.
    // Measure recovery from the actual loss, excluding shader reuploads.
    gl.finish();
    const back=new Promise(resolve=>{
      let timeout;
      canvas.addEventListener('webglcontextlost',()=>{
        timeout=setTimeout(()=>resolve(false),5000);
        setTimeout(()=>ext.restoreContext(),100);
      },{once:true});
      canvas.addEventListener('webglcontextrestored',()=>{
        clearTimeout(timeout);
        requestAnimationFrame(()=>{
          resolve(!gl.isContextLost()&&canvas===document.querySelector('canvas')&&document.querySelector('#status').hidden);
        });
      },{once:true});
    });
    ext.loseContext();
    return back;
  });
  if(restored!==null){
    assert.ok(restored,'the original canvas must resume after a transient GPU reset');
    await page.click('#orbit');
    await page.waitForFunction(()=>!document.querySelector('#atlas').hidden);
  }
  assert.deepEqual(errors,[]);
  console.log('Pinched, rotated, selected clouds, descended at 90° E and returned via history on one WebGL canvas.');
} finally {await browser.close();}
