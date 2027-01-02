// End-to-end smoke test for the offline viewer. Pass capture-weather.mjs's
// directory to also exercise the recording with both rendering APIs blocked.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const directory=process.argv[2];
const html=buildDescent(directory);
const url='http://127.0.0.1/nadir.html';
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const errors=[];
async function open(width,height){
  const page=await browser.newPage({offline:true,hasTouch:true,viewport:{width,height}});
  page.setDefaultTimeout(150000);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route(url,route=>route.fulfill({body:html,contentType:'text/html'}));
  return page;
}
try{
  const page=await open(560,480);
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.goto(url+(directory?'':'#meteo'));
  await page.waitForFunction(()=>document.querySelector('#status')?.hidden||document.querySelector('#status.replay,#free-flight'));
  assert.deepEqual(errors,[]);
  assert.equal(await page.locator('#weather-demo,#free-flight').count(),0);
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber===968);
  assert.equal(await page.inputValue('#weather-rate'),'30');
  assert.equal(await page.getAttribute('#play','title'),'Lecture');
  await page.waitForFunction(()=>!document.querySelector('#rate').hidden);
  assert.equal(await page.inputValue('#seek'),'968');
  await page.selectOption('#weather-rate','0');
  await page.click('#through-cloud');
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber>1000);
  assert.equal(await page.inputValue('#weather-rate'),'0');
  await page.selectOption('#weather-rate','1');
  await page.click('#play');
  assert.equal(await page.inputValue('#weather-rate'),'1');
  assert.equal(await page.evaluate(()=>document.querySelector('canvas').getContext('webgl2').isContextLost()),false);
  await page.close();
  assert.deepEqual(errors,[]);
  console.log('Live weather, freeze, independent flight and normal speed OK.');
  for(const workers of [true,false]){
    const mobile=await open(390,844);
    await mobile.addInitScript(workers=>{
      const original=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(name,...args){
        return name==='webgl2'?null:original.call(this,name,...args);
      };
      if(!workers)window.Worker=undefined;
    },workers);
    await mobile.goto(url+'#monde');
    await mobile.waitForFunction(()=>document.querySelector('#ff-busy')?.hidden);
    assert.equal(await mobile.locator('video').count(),0);
    assert.equal(await mobile.locator('canvas').isVisible(),true);
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const origin=await mobile.textContent('#ff-coords');
    await mobile.selectOption('#ff-weather','0');
    const cdp=await mobile.context().newCDPSession(mobile);
    const touch=(type,...xs)=>cdp.send('Input.dispatchTouchEvent',{
      type,touchPoints:xs.map((x,id)=>({x,id,y:410})),
    });
    await touch('touchStart',153,237);
    await touch('touchMove',65,325);
    await touch('touchEnd');
    await mobile.waitForFunction(()=>document.querySelector('#ff-zoom').valueAsNumber>500);
    assert.equal(await mobile.textContent('#ff-coords'),origin);
    await cdp.detach();
    await mobile.click('#ff-orbit');
    await mobile.waitForFunction(()=>document.querySelector('#ff-zoom').valueAsNumber===0);
    await mobile.mouse.move(191,386);
    await mobile.mouse.down();
    await mobile.mouse.move(132,441,{steps:5});
    await mobile.waitForTimeout(140);
    await mobile.mouse.up();
    await mobile.waitForFunction(o=>document.querySelector('#ff-coords').textContent!==o,origin);
    const frame=()=>mobile.evaluate(()=>{
      const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
      const data=ctx.getImageData(canvas.width/2-36,canvas.height/2-36,72,72).data;
      return data.reduce((hash,n)=>Math.imul(hash^n,16777619),2166136261);
    });
    await mobile.mouse.wheel(0,320);
    await mobile.waitForFunction(()=>document.querySelector('#ff-zoom').valueAsNumber>0);
    await mobile.click('#ff-clouds');
    await mobile.waitForFunction(()=>document.querySelector('#ff-height').textContent==='13,2 km');
    const chosen=await mobile.textContent('#ff-coords');
    assert.notEqual(chosen,origin);
    await mobile.waitForFunction(()=>document.querySelector('canvas').width>=388);
    const still=await frame();
    await mobile.waitForTimeout(350);
    assert.equal(await frame(),still);
    await mobile.click('#ff-travel');
    await mobile.waitForFunction(()=>document.querySelector('#ff-zoom').valueAsNumber>4900);
    await mobile.click('#ff-travel');
    assert.equal(await mobile.textContent('#ff-coords'),chosen);
    assert.equal(await mobile.inputValue('#ff-weather'),'0');
    await mobile.waitForFunction(()=>document.querySelector('#ff-travel').textContent!=='Pause');
    await mobile.waitForFunction(()=>document.querySelector('#ff-height').textContent!=='13,2 km');
    assert.notEqual(await frame(),still);
    await mobile.click('#ff-orbit');
    await mobile.waitForFunction(()=>document.querySelector('#ff-zoom').valueAsNumber===0);
    await mobile.click('#ff-home');
    await mobile.waitForFunction(o=>document.querySelector('#ff-coords').textContent===o,origin);
    // Keep the frame and the canvas when changing destination from a host.
    const original=await mobile.locator('canvas').elementHandle();
    await mobile.click('#ff-ground');
    await mobile.waitForSelector('#free-flight[data-view="ground"]');
    assert.equal(await mobile.locator('#ff-stick').isVisible(),true);
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await mobile.keyboard.press('m');
    assert.equal(await mobile.locator('#ff-stick').isVisible(),false);
    assert.equal(await mobile.locator('canvas').isVisible(),true);
    await mobile.keyboard.press('m');
    const start=await mobile.textContent('#ff-coords');
    await mobile.keyboard.down('z');
    await mobile.waitForFunction(c=>document.querySelector('#ff-coords').textContent!==c,start);
    await mobile.keyboard.up('z');
    await mobile.evaluate(()=>{location.hash='sol=46,7.9';});
    await mobile.waitForFunction(()=>document.querySelector('#ff-coords').textContent.includes('46.000000'));
    await mobile.evaluate(()=>{location.hash='monde=14,0';});
    await mobile.waitForFunction(()=>document.querySelector('#ff-coords').textContent.includes('14.000'));
    assert.equal(await original.evaluate(el=>el===document.querySelector('canvas')),true);
    assert.equal(await mobile.locator('#ff-stick').isVisible(),false);
    await mobile.close();
    assert.deepEqual(errors,[]);
    console.log('Interactive orbital drag, wheel, frozen weather, crossing, walking and new landing without WebGL 2 OK. Workers:',workers);
  }
  if(directory){
    const mobile=await open(390,844);
    await mobile.addInitScript(()=>{
      const original=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(name,...args){
        return name==='webgl2'||name==='2d'?null:original.call(this,name,...args);
      };
    });
    await mobile.goto(url);
    await mobile.waitForFunction(()=>document.querySelector('video')?.currentTime>0);
    assert.match(await mobile.innerText('#render-state'),/WebGL 2/);
    assert.equal(await mobile.locator('canvas').isVisible(),false);
    assert.equal(await mobile.locator('.actions').isVisible(),true);
    await mobile.click('[data-start="7"]');
    await mobile.waitForFunction(()=>document.querySelector('video').currentTime>=7);
    await mobile.selectOption('#replay-rate','.5');
    assert.equal(await mobile.evaluate(()=>document.querySelector('video').playbackRate),.5);
    await mobile.click('[data-start="0"]');
    await mobile.waitForFunction(()=>document.querySelector('video').currentTime<2);
    await mobile.click('#compare-weather');
    await mobile.waitForFunction(()=>[...document.querySelectorAll('#comparison img')].every(img=>img.naturalWidth===1440));
    assert.equal(await mobile.evaluate(()=>document.querySelector('video').paused),true);
    await mobile.focus('#compare-seek');
    await mobile.keyboard.press('ArrowRight');
    assert.equal(await mobile.inputValue('#compare-seek'),'501');
    assert.equal(await mobile.evaluate(()=>document.querySelector('#status').scrollWidth<=innerWidth),true);
    await mobile.click('[data-start="7"]');
    await mobile.waitForFunction(()=>!document.querySelector('video').paused);
    assert.deepEqual(errors,[]);
    console.log('Mobile WebGL unavailable, embedded video, playback speed and chapters OK.');
  }
}finally{await browser.close();}
