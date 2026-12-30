// Apply a different local hour on a live globe without navigating the page.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const html=buildDescent(),errors=[];
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true,viewport:{width:720,height:405}});
  page.setDefaultTimeout(90000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  const path='http://127.0.0.1/nadir.html?heure=10&jour=80';
  let loads=0;
  await page.route(/nadir\.html/,route=>{
    loads++;
    return route.fulfill({body:html,contentType:'text/html'});
  });
  await page.goto(path+'#vol=0,30,0.06000000');
  await page.waitForFunction(()=>document.querySelector('#status').hidden);
  await page.selectOption('#weather-rate','0');
  const previous=await page.evaluateHandle(()=>document.querySelector('canvas'));
  await page.click('#sun-control');
  assert.equal(await page.inputValue('#solar-hour'),'12:00');
  await page.fill('#solar-number','266');
  await page.click('#next-eclipse');
  assert.equal(await page.inputValue('#solar-number'),'267');
  assert.equal(await page.inputValue('#solar-hour'),'02:49');
  assert.ok(await page.isHidden('#moon-aim'));
  assert.ok(await page.isHidden('#ocean-state'));
  assert.equal(await page.locator('#sky-target optgroup').first().locator('option').count(),7);
  await page.selectOption('#sky-target','sirius');
  assert.match(await page.textContent('#object-position'),/Magnitude -1,4/);
  assert.ok(await page.isHidden('#moon-aim'));
  assert.equal(await page.inputValue('#lunar-minute'),'169');
  assert.match(await page.textContent('#lunar-events'),/Lever/);
  await page.focus('#lunar-minute');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.inputValue('#solar-hour'),'02:48');
  await page.fill('#solar-hour','02:48');
  assert.match(await page.textContent('#lunar-phase'),/Éclipse lunaire · 89 %/);
  assert.match(await page.textContent('#lunar-tide'),/Marée d’équilibre/);
  await page.fill('#solar-number','1');
  await page.fill('#solar-hour','00:30');
  assert.ok(await page.isDisabled('#solar-apply'));
  await page.fill('#solar-hour','21:30');
  await page.keyboard.press('Escape');
  assert.equal(page.url(),path+'#vol=0,30,0.06000000');
  await page.click('#sun-control');
  assert.equal(await page.inputValue('#solar-hour'),'12:00');
  assert.equal(await page.inputValue('#solar-number'),'80');
  await page.fill('#solar-hour','19:15');
  await page.selectOption('#solar-day','172');
  assert.equal(await page.inputValue('#solar-number'),'172');
  await page.click('#solar-panel [type=submit]');
  await page.waitForFunction(()=>!document.querySelector('#solar-panel').open);
  const url=new URL(page.url());
  assert.equal(url.searchParams.get('heure'),'17.25');
  assert.equal(url.searchParams.get('jour'),'172');
  assert.equal(url.hash,'#vol=0,30,0.06000000');
  assert.equal(loads,1);
  assert.ok(await previous.evaluate(canvas=>canvas===document.querySelector('canvas')&&
    !canvas.getContext('webgl2').isContextLost()));
  await page.click('#sun-control');
  assert.equal(await page.inputValue('#solar-hour'),'19:15');
  assert.deepEqual(errors,[]);
  console.log('Local hour, season, cancellation, position and WebGL canvas preserved.');
}finally{await browser.close();}
