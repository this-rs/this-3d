// Exercise the offline WebGL player with real right-button and wheel events.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const html=buildDescent(),errors=[];
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true,viewport:{width:720,height:405},
    userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'});
  page.setDefaultTimeout(90000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  const path='http://127.0.0.1/nadir.html';
  let loads=0;
  await page.route(path,route=>{
    loads++;
    return route.fulfill({body:html,contentType:'text/html'});
  });
  await page.goto(path+'#vol=-48,-140,0.25000000');
  await page.waitForFunction(()=>{
    const seek=document.querySelector('#seek');
    return document.querySelector('#status').hidden&&seek.valueAsNumber===.25*seek.max;
  });
  await page.selectOption('#weather-rate','0');
  const wheel=page.locator('#wheel-direction');
  assert.equal(await wheel.getAttribute('aria-pressed'),'true');

  // The scrubber can display the pending goal. Watch the height of every
  // rendered frame as well, so even a brief return to orbit fails the test.
  const flight=await page.evaluateHandle(()=>{
    const canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl2');
    const height=document.querySelector('#height'),seek=document.querySelector('#seek');
    const state={canvas,gl,peak:0,movedDuringZoom:false,builds:[]};
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data,...options){
      if(data?.job==='mesh')state.builds.push([data.lat,data.lon]);
      return send.call(this,data,...options);
    };
    canvas.addEventListener('pointerdown',e=>state.id=e.pointerId);
    const sample=()=>{
      const km=Number(height.textContent.replace(/\s|km/g,'').replace(',','.'));
      state.peak=Math.max(state.peak,km);
    };
    sample();
    new MutationObserver(sample).observe(height,{childList:true,characterData:true,subtree:true});
    canvas.addEventListener('pointermove',event=>{
      const t=seek.valueAsNumber/seek.max;
      if(event.buttons===2&&t>.25&&t<.30)state.movedDuringZoom=true;
    });
    // Sample before the player hides the reticle. The zoom can advance
    // between a Playwright read and the actual button release.
    canvas.addEventListener('pointerup',()=>{
      const output=document.querySelector('#aim-coords');
      state.target=output.dataset.lat&&output.dataset.lon?
        [output.dataset.lat,output.dataset.lon]:output.value.split(/,\s*/);
    },{capture:true,once:true});
    return state;
  });
  const right={button:'right'};
  const aim=page.locator('#aim-coords');
  await page.mouse.move(360,200);
  await page.mouse.down(right);
  await page.mouse.move(393,215);
  await aim.waitFor({state:'visible'});
  const first=await aim.textContent();
  await page.mouse.wheel(0,-275);
  await page.waitForFunction(()=>{
    const seek=document.querySelector('#seek');
    return seek.valueAsNumber>.25*seek.max;
  });
  await page.mouse.move(440,173,{steps:2});
  await page.waitForFunction(before=>document.querySelector('#aim-coords').value!==before,first);
  assert.ok(await flight.evaluate(state=>state.movedDuringZoom),'the drag must continue during zoom');
  await page.mouse.up(right);
  const target=await flight.evaluate(state=>state.target);
  assert.equal(target.length,2);
  assert.notDeepEqual(target.map(Number),[-48,-140]);
  await page.waitForFunction(()=>{
    const seek=document.querySelector('#seek');
    return document.querySelector('canvas').ariaBusy==='false'&&seek.valueAsNumber===.30*seek.max&&
      location.hash.endsWith(',0.30000000');
  });
  const route=await page.evaluate(()=>location.hash);
  assert.equal(route,'#vol='+target.join(',')+',0.30000000','the last shown destination must win');
  assert.ok(await flight.evaluate(state=>state.peak<1000),'the camera returned to orbit');

  // Cancelling the next gesture must also consume its eventual pointerup.
  await page.mouse.down(right);
  await page.mouse.move(390,190);
  await aim.waitFor({state:'visible'});
  await page.keyboard.press('Escape');
  await aim.waitFor({state:'hidden'});
  await page.mouse.up(right);
  assert.equal(await page.evaluate(()=>location.hash),route);
  assert.equal(await page.getAttribute('canvas','aria-busy'),'false');

  // Release capture during a real drag. Queue more grabs in one task so a
  // fast machine cannot finish preparing the site between interruptions.
  await page.mouse.down(right);
  await page.mouse.move(420,202);
  await aim.waitFor({state:'visible'});
  const series=await flight.evaluate(state=>{
    const {canvas,id}=state,output=document.querySelector('#aim-coords');
    const sample=()=>[Number(output.dataset.lat),Number(output.dataset.lon)];
    const busy=()=>canvas.ariaBusy==='true'&&!output.hidden;
    const pointer=(type,x,buttons=2,target=canvas)=>target.dispatchEvent(new PointerEvent(type,{
      bubbles:true,pointerType:'mouse',pointerId:id,button:2,buttons,clientX:x,clientY:202
    }));
    const grab=x=>{
      pointer('pointerdown',420);
      pointer('pointermove',x);
    };
    state.builds.length=0;
    const first=sample();
    pointer('lostpointercapture',0,0);
    const lost=busy();
    grab(430);
    const second=sample();
    pointer('pointercancel',0,0);
    const cancelled=busy();
    grab(422);
    dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    const restored=sample();
    grab(430);
    const beforeHover=sample();
    pointer('pointermove',100,0);
    const hover=busy()&&String(sample())===String(beforeHover);
    grab(430);
    pointer('pointerup',435,0,window);
    const outside=busy();
    grab(430);
    dispatchEvent(new Event('blur'));
    return {lost,cancelled,restored,hover,outside,blur:busy(),first,second,last:sample()};
  });
  await page.mouse.up(right);
  for(const key of ['lost','cancelled','hover','outside','blur'])assert.ok(series[key],key);
  assert.deepEqual(series.restored,series.second,'Escape returns to the previous release');
  assert.ok(series.last[1]<series.second[1]&&series.second[1]<series.first[1],
    'successive rightward grabs continue west from the last target');
  await page.waitForFunction(()=>document.querySelector('canvas').ariaBusy==='false'&&
    document.querySelector('#aim-coords').hidden);
  assert.deepEqual(await flight.evaluate(state=>state.builds),[series.last],
    'only the final release should start a terrain worker');
  assert.equal(await page.evaluate(()=>location.hash),
    '#vol='+series.last.map(n=>n.toFixed(7)).join(',')+',0.30000000');
  assert.ok(await flight.evaluate(state=>state.peak<1000),'a second grab returned to orbit');
  await wheel.click();
  assert.equal(await wheel.getAttribute('aria-pressed'),'false');
  assert.equal(await page.evaluate(()=>localStorage.getItem('nadir.invertWheel')),'false');
  // A single held button must work through the end of the globe chart.
  await page.locator('#orbit').click();
  await page.locator('#atlas').waitFor({state:'visible'});
  await page.mouse.move(360,200);
  await page.mouse.down(right);
  await page.mouse.move(383,215);
  await page.mouse.wheel(0,825);
  await page.waitForFunction(()=>{
    const seek=document.querySelector('#seek');
    return seek.valueAsNumber===.15*seek.max&&document.querySelector('#atlas').hidden;
  });
  await page.mouse.move(400,217);
  await aim.waitFor({state:'visible'});
  await page.mouse.up(right);
  await page.waitForFunction(()=>document.querySelector('canvas').ariaBusy==='false'&&
    location.hash.endsWith(',0.15000000')&&document.querySelector('#aim-coords').hidden);
  assert.ok(await flight.evaluate(({canvas,gl})=>gl&&canvas===document.querySelector('canvas')&&
    gl===canvas.getContext('webgl2')&&!gl.isContextLost()));
  assert.equal(loads,1,'steering must keep the original document');
  assert.deepEqual(errors,[]);
  console.log('Steered during zoom, recovered interrupted grabs and built one terrain for the final target.');
} finally {await browser.close();}
